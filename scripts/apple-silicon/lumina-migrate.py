#!/usr/bin/env python3
from __future__ import annotations

import argparse
import dataclasses
import datetime as dt
import gzip
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
IMMICH_MACOS_SH = Path(__file__).resolve().parent / "immich-macos.sh"
MIGRATIONS_DIR = REPO_ROOT / ".immich-migrations"
ENV_ISOLATED_PATH = REPO_ROOT / ".env.isolated"

MEDIA_SUBDIRS = ("library", "upload", "thumbs", "encoded-video", "profile", "backups")
MUTABLE_SUBDIRS = ("thumbs", "encoded-video", "profile", "backups")
ORIGINAL_SUBDIRS = ("library", "upload")

SINGLE_PATH_COLUMNS: tuple[tuple[str, str], ...] = (
    ("asset", "originalPath"),
    ("asset_file", "path"),
    ("person", "thumbnailPath"),
    ("user", "profileImagePath"),
    ("asset_upload", "path"),
    ("asset_upload", "sidecarPath"),
    ("move", "oldPath"),
    ("move", "newPath"),
    ("integrity_report", "path"),
)

ARRAY_PATH_COLUMNS: tuple[tuple[str, str], ...] = (("library", "importPaths"),)

LUMINA_TABLES: tuple[str, ...] = (
    "lumina_search_embedding_cache",
    "lumina_search_history",
    "lumina_face_metadata",
)

COUNT_QUERIES: tuple[tuple[str, str], ...] = (
    ("users", 'SELECT count(*) FROM "user" WHERE "deletedAt" IS NULL'),
    ("assets_total", "SELECT count(*) FROM asset"),
    ("assets_active", "SELECT count(*) FROM asset WHERE status = 'active'"),
    ("photos", "SELECT count(*) FROM asset WHERE type = 'IMAGE' AND status = 'active'"),
    ("videos", "SELECT count(*) FROM asset WHERE type = 'VIDEO' AND status = 'active'"),
    ("albums", 'SELECT count(*) FROM album WHERE "deletedAt" IS NULL'),
    ("people_total", "SELECT count(*) FROM person"),
    ("people_named", "SELECT count(*) FROM person WHERE name IS NOT NULL AND btrim(name) <> ''"),
    ("faces", "SELECT count(*) FROM asset_face"),
    ("locations_exif", "SELECT count(*) FROM asset_exif WHERE latitude IS NOT NULL AND longitude IS NOT NULL"),
    ("tags", "SELECT count(*) FROM tag"),
    ("memories", 'SELECT count(*) FROM memory WHERE "deletedAt" IS NULL'),
    ("smart_search_embeddings", "SELECT count(*) FROM smart_search"),
    ("external_libraries", 'SELECT count(*) FROM library WHERE "deletedAt" IS NULL'),
)

DEFAULT_ISOLATED_PG_CONTAINER = "immich_exp_postgres"
DEFAULT_ISOLATED_DB_NAME = "immich_exp"
DEFAULT_ISOLATED_DB_USER = "postgres"
DEFAULT_SOURCE_SERVER_CONTAINER = "immich_server"
DEFAULT_SOURCE_PG_CONTAINER = "immich_postgres"
DEFAULT_SOURCE_URL = "http://127.0.0.1:2283"

RESTRICT_LINE_RE = re.compile(r"^\\(un)?restrict\b")
SEARCH_PATH_OLD = "SELECT pg_catalog.set_config('search_path', '', false);"
SEARCH_PATH_NEW = "SELECT pg_catalog.set_config('search_path', 'public, pg_catalog', true);"
DROP_EXTENSION_RE = re.compile(r"^DROP EXTENSION\b", re.IGNORECASE)
CREATE_SCHEMA_PUBLIC_RE = re.compile(r"^CREATE SCHEMA public;\s*$", re.IGNORECASE)
DROP_SCHEMA_PUBLIC_RE = re.compile(r"^DROP SCHEMA\b.*\bpublic\b", re.IGNORECASE)


@dataclasses.dataclass(frozen=True)
class PgTarget:
    container: str | None = None
    db_url: str | None = None
    database: str = "immich"
    user: str = "postgres"
    host: str = "127.0.0.1"
    port: int = 5432

    def identity(self) -> tuple[str, str, str, int]:
        if self.container:
            return ("container", self.container, self.database, 0)
        if self.db_url:
            return ("url", self.db_url, self.database, 0)
        return ("tcp", self.host, self.database, self.port)

    def label(self) -> str:
        if self.container:
            return f"docker:{self.container}/{self.database} (user={self.user})"
        if self.db_url:
            return f"url:{re.sub(r'://[^@]+@', '://***@', self.db_url)}"
        return f"tcp:{self.host}:{self.port}/{self.database} (user={self.user})"


@dataclasses.dataclass(frozen=True)
class MountLayout:
    container_media_root: str
    host_base_path: str | None
    subdir_host_paths: dict[str, str]
    external_mounts: dict[str, str]

    def resolve_subdir_host_path(self, subdir: str) -> str | None:
        if subdir in self.subdir_host_paths:
            return self.subdir_host_paths[subdir]
        if self.host_base_path:
            return str(Path(self.host_base_path) / subdir)
        return None


def log_info(msg: str) -> None:
    print(f"[INFO] {msg}")


def log_ok(msg: str) -> None:
    print(f"[OK] {msg}")


def log_warn(msg: str) -> None:
    print(f"[WARN] {msg}", file=sys.stderr)


def log_err(msg: str) -> None:
    print(f"[ERROR] {msg}", file=sys.stderr)


def sql_literal(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def normalize_prefix(prefix: str) -> str:
    cleaned = prefix.strip()
    if cleaned != "/":
        cleaned = cleaned.rstrip("/")
    return cleaned


def parse_env_file(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        value = os.path.expandvars(value)
        values[key] = value
    return values


def load_isolated_defaults() -> dict[str, str]:
    env = parse_env_file(ENV_ISOLATED_PATH)
    home = str(Path.home())
    return {
        "media_location": env.get("IMMICH_MEDIA_LOCATION", f"{home}/immich-experimental-data"),
        "db_name": env.get("ISOLATED_DB_NAME", env.get("DB_DATABASE_NAME", DEFAULT_ISOLATED_DB_NAME)),
        "db_user": env.get("DB_USERNAME", DEFAULT_ISOLATED_DB_USER),
        "db_port": env.get("DB_PORT", "5433"),
        "server_port": env.get("IMMICH_PORT", "3283"),
    }


def run_cmd(
    cmd: list[str],
    *,
    input_text: str | None = None,
    check: bool = True,
    capture: bool = True,
) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        cmd,
        input=input_text,
        text=True,
        capture_output=capture,
        check=check,
    )


def docker_inspect_json(container: str) -> dict[str, Any] | None:
    try:
        res = run_cmd(["docker", "inspect", container], check=False)
    except FileNotFoundError:
        return None
    if res.returncode != 0 or not res.stdout.strip():
        return None
    try:
        parsed = json.loads(res.stdout)
        return parsed[0] if isinstance(parsed, list) and parsed else None
    except json.JSONDecodeError:
        return None


def parse_container_env(inspect_data: dict[str, Any]) -> dict[str, str]:
    env_map: dict[str, str] = {}
    for item in inspect_data.get("Config", {}).get("Env", []) or []:
        if "=" in item:
            k, v = item.split("=", 1)
            env_map[k] = v
    return env_map


def parse_docker_mounts(inspect_data: dict[str, Any], media_location_override: str | None = None) -> MountLayout:
    env_map = parse_container_env(inspect_data)
    container_root = normalize_prefix(
        media_location_override or env_map.get("IMMICH_MEDIA_LOCATION") or "/data"
    )

    mounts = inspect_data.get("Mounts", []) or []
    host_base: str | None = None
    subdir_hosts: dict[str, str] = {}
    external_mounts: dict[str, str] = {}

    for mount in mounts:
        dest = normalize_prefix(str(mount.get("Destination", "")))
        source = str(mount.get("Source", ""))
        if not dest or not source:
            continue
        if dest == container_root:
            host_base = source
            continue
        prefix_with_slash = f"{container_root}/"
        if dest.startswith(prefix_with_slash):
            rel = dest[len(prefix_with_slash) :]
            if rel in MEDIA_SUBDIRS:
                subdir_hosts[rel] = source
            else:
                external_mounts[dest] = source
            continue
        if dest in ("/cache", "/etc/localtime", "/usr/src/app/upload"):
            if dest == "/usr/src/app/upload" and host_base is None and not media_location_override:
                container_root = "/usr/src/app/upload"
                host_base = source
            continue
        if mount.get("Type") == "bind":
            external_mounts[dest] = source

    return MountLayout(
        container_media_root=container_root,
        host_base_path=host_base,
        subdir_host_paths=subdir_hosts,
        external_mounts=external_mounts,
    )


def discover_source_pg(
    container: str | None,
    db_url: str | None,
    database: str | None,
    user: str | None,
) -> PgTarget:
    if db_url:
        return PgTarget(db_url=db_url, database=database or "immich", user=user or "postgres")

    pg_container = container or DEFAULT_SOURCE_PG_CONTAINER
    inspect_data = docker_inspect_json(pg_container)
    env_map = parse_container_env(inspect_data) if inspect_data else {}
    resolved_user = user or env_map.get("POSTGRES_USER") or "postgres"
    resolved_db = database or env_map.get("POSTGRES_DB") or "immich"
    return PgTarget(container=pg_container, database=resolved_db, user=resolved_user)


def psql_command(target: PgTarget, extra_args: list[str] | None = None, database_override: str | None = None) -> list[str]:
    db_name = database_override or target.database
    args = extra_args or []
    if target.container:
        return ["docker", "exec", "-i", target.container, "psql", "-U", target.user, "-d", db_name, *args]
    if target.db_url:
        return ["psql", target.db_url, *args]
    return ["psql", "-h", target.host, "-p", str(target.port), "-U", target.user, "-d", db_name, *args]


def pg_dump_command(target: PgTarget) -> list[str]:
    base_flags = ["--no-owner", "--no-acl", "--format=plain"]
    if target.container:
        return ["docker", "exec", target.container, "pg_dump", "-U", target.user, "-d", target.database, *base_flags]
    if target.db_url:
        return ["pg_dump", target.db_url, *base_flags]
    return ["pg_dump", "-h", target.host, "-p", str(target.port), "-U", target.user, "-d", target.database, *base_flags]


def psql_query(target: PgTarget, sql: str, database_override: str | None = None) -> str:
    cmd = psql_command(target, ["-At", "-F", "\t", "-v", "ON_ERROR_STOP=1", "-c", sql], database_override=database_override)
    res = run_cmd(cmd)
    return res.stdout.strip()


def psql_execute_script(target: PgTarget, sql: str, database_override: str | None = None) -> str:
    cmd = psql_command(target, ["-v", "ON_ERROR_STOP=1"], database_override=database_override)
    res = run_cmd(cmd, input_text=sql)
    return res.stdout


def query_http_version(base_url: str) -> dict[str, Any] | None:
    url = f"{base_url.rstrip('/')}/api/server/version"
    try:
        with urllib.request.urlopen(url, timeout=3) as resp:
            if resp.status == 200:
                return json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError):
        return None
    return None


def collect_db_counts(target: PgTarget) -> dict[str, int]:
    counts: dict[str, int] = {}
    for key, query in COUNT_QUERIES:
        try:
            raw = psql_query(target, query)
            counts[key] = int(raw) if raw else 0
        except (subprocess.CalledProcessError, ValueError):
            counts[key] = -1
    return counts


def detect_db_path_prefixes(target: PgTarget) -> list[str]:
    existing_cols = get_existing_columns(target)
    parts: list[str] = []
    if ("asset", "originalPath") in existing_cols:
        parts.append('(SELECT "originalPath" AS p FROM asset WHERE "isExternal" = false LIMIT 500)')
    if ("asset_file", "path") in existing_cols:
        parts.append("(SELECT path AS p FROM asset_file LIMIT 500)")
    if ("person", "thumbnailPath") in existing_cols:
        parts.append('(SELECT "thumbnailPath" AS p FROM person WHERE "thumbnailPath" <> \'\' LIMIT 200)')
    if not parts:
        return []
    union_sql = "\n      UNION ALL\n      ".join(parts)
    sql = f"""
    WITH sample_paths AS (
      {union_sql}
    )
    SELECT DISTINCT
      CASE
        WHEN p ~ '^(.+)/(library|upload|thumbs|encoded-video|profile|backups)/'
          THEN regexp_replace(p, '/(library|upload|thumbs|encoded-video|profile|backups)/.*$', '')
        ELSE NULL
      END AS prefix
    FROM sample_paths
    WHERE p IS NOT NULL AND p <> ''
    ORDER BY 1;
    """
    raw = psql_query(target, sql)
    return [line.strip() for line in raw.splitlines() if line.strip()]


def detect_external_library_paths(target: PgTarget) -> list[str]:
    sql = 'SELECT DISTINCT unnest("importPaths") FROM library WHERE "deletedAt" IS NULL ORDER BY 1;'
    try:
        raw = psql_query(target, sql)
    except subprocess.CalledProcessError:
        return []
    return [line.strip() for line in raw.splitlines() if line.strip()]


def get_existing_columns(target: PgTarget) -> set[tuple[str, str]]:
    sql = """
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = 'public';
    """
    raw = psql_query(target, sql)
    cols: set[tuple[str, str]] = set()
    for line in raw.splitlines():
        if "\t" in line:
            table, col = line.split("\t", 1)
            cols.add((table, col))
    return cols


def parse_subdir_maps(raw_maps: list[str] | None) -> dict[str, str]:
    mapping: dict[str, str] = {}
    for item in raw_maps or []:
        if "=" not in item:
            raise ValueError(f"Invalid --subdir-map '{item}'. Expected format: subdir=/host/path")
        sub, host_path = item.split("=", 1)
        sub = sub.strip()
        if sub not in MEDIA_SUBDIRS:
            raise ValueError(f"Invalid subdir '{sub}' in --subdir-map. Must be one of: {', '.join(MEDIA_SUBDIRS)}")
        mapping[sub] = str(Path(host_path.strip()).expanduser().resolve())
    return mapping


def apply_subdir_overrides(layout: MountLayout, overrides: dict[str, str]) -> MountLayout:
    if not overrides:
        return layout
    merged = dict(layout.subdir_host_paths)
    merged.update(overrides)
    return MountLayout(
        container_media_root=layout.container_media_root,
        host_base_path=layout.host_base_path,
        subdir_host_paths=merged,
        external_mounts=layout.external_mounts,
    )


def find_missing_host_mounts(layout: MountLayout) -> list[tuple[str, str]]:
    missing: list[tuple[str, str]] = []
    for subdir in MEDIA_SUBDIRS:
        resolved = layout.resolve_subdir_host_path(subdir)
        if resolved and not Path(resolved).exists():
            missing.append((subdir, resolved))
    return missing


def get_free_space_gib(path: Path) -> float | None:
    probe = path
    while not probe.exists() and probe != probe.parent:
        probe = probe.parent
    try:
        usage = shutil.disk_usage(probe)
        return usage.free / (1024**3)
    except OSError:
        return None


def parse_remap_pairs(raw_remaps: list[str] | None) -> list[tuple[str, str]]:
    pairs: list[tuple[str, str]] = []
    for item in raw_remaps or []:
        if "=" not in item:
            raise ValueError(f"Invalid --remap '{item}'. Expected format: /old/prefix=/new/prefix")
        src, dst = item.split("=", 1)
        src = normalize_prefix(src)
        dst = normalize_prefix(dst)
        if not src or not dst:
            raise ValueError(f"Invalid --remap '{item}'. Both sides must be non-empty paths.")
        if src != dst:
            pairs.append((src, dst))
    return pairs


def generate_path_rewrite_sql(
    remaps: list[tuple[str, str]],
    existing_columns: set[tuple[str, str]],
    *,
    clear_integrity_report: bool = True,
) -> str:
    statements: list[str] = ["BEGIN;"]

    if clear_integrity_report and ("integrity_report", "path") in existing_columns:
        statements.append("DELETE FROM integrity_report;")

    for old_prefix, new_prefix in remaps:
        old_norm = normalize_prefix(old_prefix)
        new_norm = normalize_prefix(new_prefix)
        if old_norm == new_norm:
            continue
        old_lit = sql_literal(old_norm)
        old_slash_lit = sql_literal(f"{old_norm}/")
        old_like_lit = sql_literal(f"{old_norm}/%")
        new_lit = sql_literal(new_norm)
        new_slash_lit = sql_literal(f"{new_norm}/")
        cut_index = len(old_norm) + 2

        for table, column in SINGLE_PATH_COLUMNS:
            if (table, column) not in existing_columns:
                continue
            if table == "integrity_report" and clear_integrity_report:
                continue
            q_table = f'"{table}"'
            q_col = f'"{column}"'
            statements.append(
                f"UPDATE {q_table} "
                f"SET {q_col} = CASE "
                f"WHEN {q_col} = {old_lit} THEN {new_lit} "
                f"ELSE {new_slash_lit} || substr({q_col}, {cut_index}) "
                f"END "
                f"WHERE {q_col} = {old_lit} OR {q_col} LIKE {old_like_lit};"
            )

        for table, column in ARRAY_PATH_COLUMNS:
            if (table, column) not in existing_columns:
                continue
            q_table = f'"{table}"'
            q_col = f'"{column}"'
            statements.append(
                f"UPDATE {q_table} "
                f"SET {q_col} = ARRAY("
                f"SELECT CASE "
                f"WHEN elem = {old_lit} THEN {new_lit} "
                f"WHEN elem LIKE {old_like_lit} THEN {new_slash_lit} || substr(elem, {cut_index}) "
                f"ELSE elem END "
                f"FROM unnest({q_col}) AS elem"
                f") "
                f"WHERE EXISTS ("
                f"SELECT 1 FROM unnest({q_col}) AS elem "
                f"WHERE elem = {old_lit} OR elem LIKE {old_like_lit}"
                f");"
            )

    statements.append("COMMIT;")
    return "\n".join(statements) + "\n"


def sanitize_dump_line(line: str) -> str | None:
    if RESTRICT_LINE_RE.match(line):
        return None
    if DROP_EXTENSION_RE.match(line) or DROP_SCHEMA_PUBLIC_RE.match(line) or CREATE_SCHEMA_PUBLIC_RE.match(line):
        return None
    if SEARCH_PATH_OLD in line:
        return line.replace(SEARCH_PATH_OLD, SEARCH_PATH_NEW)
    return line


def dump_postgres_to_gzip(source: PgTarget, dest_gz: Path) -> int:
    dest_gz.parent.mkdir(parents=True, exist_ok=True)
    cmd = pg_dump_command(source)
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    assert proc.stdout is not None and proc.stderr is not None
    total_bytes = 0
    with gzip.open(dest_gz, "wb", compresslevel=6) as gz_out:
        while True:
            chunk = proc.stdout.read(1024 * 1024)
            if not chunk:
                break
            gz_out.write(chunk)
            total_bytes += len(chunk)
    stderr_bytes = proc.stderr.read()
    ret = proc.wait()
    if ret != 0:
        dest_gz.unlink(missing_ok=True)
        raise RuntimeError(f"pg_dump failed (exit {ret}): {stderr_bytes.decode('utf-8', errors='replace').strip()}")
    return total_bytes


def recreate_target_database(target: PgTarget) -> None:
    db_ident = '"' + target.database.replace('"', '""') + '"'
    db_lit = sql_literal(target.database)
    terminate_sql = (
        f"SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
        f"WHERE datname = {db_lit} AND pid <> pg_backend_pid();"
    )
    psql_execute_script(target, terminate_sql, database_override="postgres")
    psql_execute_script(target, f"DROP DATABASE IF EXISTS {db_ident};", database_override="postgres")
    psql_execute_script(target, f"CREATE DATABASE {db_ident};", database_override="postgres")
    ext_sql = "\n".join(
        [
            "CREATE EXTENSION IF NOT EXISTS vchord CASCADE;",
            "CREATE EXTENSION IF NOT EXISTS earthdistance CASCADE;",
            "CREATE EXTENSION IF NOT EXISTS pg_trgm;",
            "CREATE EXTENSION IF NOT EXISTS unaccent;",
            'CREATE EXTENSION IF NOT EXISTS "uuid-ossp";',
        ]
    )
    psql_execute_script(target, ext_sql)


def restore_dump_to_postgres(dump_path: Path, target: PgTarget) -> None:
    recreate_target_database(target)
    cmd = psql_command(target, ["-v", "ON_ERROR_STOP=1"])
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    assert proc.stdin is not None and proc.stdout is not None and proc.stderr is not None

    opener = gzip.open if dump_path.suffix == ".gz" else open
    with opener(dump_path, "rt", encoding="utf-8", errors="surrogateescape") as src_file:
        for line in src_file:
            cleaned = sanitize_dump_line(line)
            if cleaned is not None:
                proc.stdin.write(cleaned.encode("utf-8", errors="surrogateescape"))
    proc.stdin.close()

    stdout_bytes = proc.stdout.read()
    stderr_bytes = proc.stderr.read()
    ret = proc.wait()
    if ret != 0:
        err_tail = stderr_bytes.decode("utf-8", errors="replace").splitlines()[-25:]
        out_tail = stdout_bytes.decode("utf-8", errors="replace").splitlines()[-10:]
        raise RuntimeError(
            f"psql restore failed (exit {ret}):\n" + "\n".join(err_tail or out_tail)
        )


def assert_distinct_source_and_target(source: PgTarget, target: PgTarget) -> None:
    if source.identity() == target.identity():
        raise ValueError(
            f"Refusing destructive clone: source ({source.label()}) and target ({target.label()}) are identical."
        )


def copy_tree_fast(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.is_symlink():
        dst.unlink()
    if not dst.exists():
        res = run_cmd(["cp", "-cR", str(src), str(dst)], check=False, capture=True)
        if res.returncode == 0:
            return
        if dst.exists():
            shutil.rmtree(dst)
    if shutil.which("rsync"):
        dst.mkdir(parents=True, exist_ok=True)
        res = run_cmd(["rsync", "-a", "--delete", f"{src}/", f"{dst}/"], check=False, capture=True)
        if res.returncode == 0:
            return
    if dst.exists():
        shutil.rmtree(dst)
    shutil.copytree(src, dst)


def link_dir(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.is_symlink():
        if dst.resolve() == src.resolve():
            return
        dst.unlink()
    elif dst.exists():
        if any(dst.iterdir()):
            raise RuntimeError(
                f"Target directory {dst} already exists and is non-empty. Choose an empty --target-media directory or --media-mode copy."
            )
        dst.rmdir()
    dst.symlink_to(src)


def merge_trees_symlink(branches: list[Path], dst: Path, *, dry_run: bool = False) -> dict[str, int]:
    existing_branches = [b for b in branches if b.is_dir()]
    stats = {"dir_links": 0, "file_links": 0, "merged_dirs": 0, "duplicates_skipped": 0}
    if not existing_branches:
        if not dry_run:
            dst.mkdir(parents=True, exist_ok=True)
        return stats
    if len(existing_branches) == 1:
        stats["dir_links"] += 1
        if not dry_run:
            link_dir(existing_branches[0], dst)
        return stats

    def merge_level(dirs: list[Path], target: Path) -> None:
        stats["merged_dirs"] += 1
        if not dry_run:
            if target.is_symlink():
                target.unlink()
            target.mkdir(parents=True, exist_ok=True)
        entries_by_name: dict[str, list[Path]] = {}
        for d in dirs:
            try:
                children = sorted(d.iterdir(), key=lambda p: p.name)
            except OSError:
                continue
            for child in children:
                if child.name in (".immich", ".DS_Store"):
                    continue
                entries_by_name.setdefault(child.name, []).append(child)

        for name, candidates in entries_by_name.items():
            target_child = target / name
            dir_candidates = [c for c in candidates if c.is_dir() and not c.is_symlink()]
            if len(candidates) == 1:
                only = candidates[0]
                if only.is_dir():
                    stats["dir_links"] += 1
                else:
                    stats["file_links"] += 1
                if not dry_run:
                    if target_child.is_symlink() or target_child.is_file():
                        target_child.unlink()
                    elif target_child.is_dir():
                        shutil.rmtree(target_child)
                    target_child.symlink_to(only)
            elif len(dir_candidates) == len(candidates):
                merge_level(dir_candidates, target_child)
            else:
                winner = candidates[0]
                stats["duplicates_skipped"] += len(candidates) - 1
                if winner.is_dir():
                    stats["dir_links"] += 1
                else:
                    stats["file_links"] += 1
                if not dry_run:
                    if target_child.is_symlink() or target_child.is_file():
                        target_child.unlink()
                    elif target_child.is_dir():
                        shutil.rmtree(target_child)
                    target_child.symlink_to(winner)

    merge_level(existing_branches, dst)
    return stats


def resolve_merge_branch_paths(merge_sources: list[str], subdir: str) -> list[Path]:
    paths: list[Path] = []
    for raw in merge_sources:
        base = Path(raw).expanduser().resolve()
        candidate = base / subdir
        if candidate.is_dir():
            paths.append(candidate)
    return paths


def ensure_immich_markers(media_root: Path) -> None:
    for subdir in MEDIA_SUBDIRS:
        sub_path = media_root / subdir
        sub_path.mkdir(parents=True, exist_ok=True)
        marker = sub_path / ".immich"
        if not marker.exists():
            marker.touch()


def prepare_media_layout(
    layout: MountLayout,
    target_media: Path,
    mode: str,
    *,
    dry_run: bool,
    merge_sources: list[str] | None = None,
) -> list[dict[str, str]]:
    actions: list[dict[str, str]] = []
    if not dry_run:
        target_media.mkdir(parents=True, exist_ok=True)

    for subdir in MEDIA_SUBDIRS:
        dst_path = target_media / subdir
        if merge_sources and subdir in ORIGINAL_SUBDIRS:
            branch_paths = resolve_merge_branch_paths(merge_sources, subdir)
            if branch_paths:
                stats = merge_trees_symlink(branch_paths, dst_path, dry_run=dry_run)
                src_desc = " + ".join(str(p) for p in branch_paths)
                action_desc = (
                    f"merge-symlink ({stats['dir_links']}d/{stats['file_links']}f"
                    + (f", {stats['duplicates_skipped']}dup" if stats["duplicates_skipped"] else "")
                    + ")"
                )
                actions.append({"subdir": subdir, "action": action_desc, "source": src_desc, "target": str(dst_path)})
                continue

        src_str = layout.resolve_subdir_host_path(subdir)
        if not src_str:
            actions.append({"subdir": subdir, "action": "mkdir-empty", "source": "", "target": str(dst_path)})
            if not dry_run:
                dst_path.mkdir(parents=True, exist_ok=True)
            continue

        src_path = Path(src_str)
        if not src_path.exists():
            actions.append({"subdir": subdir, "action": "mkdir-missing-src", "source": src_str, "target": str(dst_path)})
            if not dry_run:
                dst_path.mkdir(parents=True, exist_ok=True)
            continue

        should_symlink = mode == "symlink" or (mode == "hybrid" and subdir in ORIGINAL_SUBDIRS)
        if should_symlink:
            actions.append({"subdir": subdir, "action": "symlink", "source": src_str, "target": str(dst_path)})
            if not dry_run:
                link_dir(src_path, dst_path)
        else:
            actions.append({"subdir": subdir, "action": "copy", "source": src_str, "target": str(dst_path)})
            if not dry_run:
                copy_tree_fast(src_path, dst_path)

    if not dry_run:
        ensure_immich_markers(target_media)
    return actions


def update_env_file(env_path: Path, updates: dict[str, str]) -> None:
    lines = env_path.read_text(encoding="utf-8").splitlines() if env_path.is_file() else []
    remaining = dict(updates)
    new_lines: list[str] = []
    for line in lines:
        stripped = line.strip()
        if stripped and not stripped.startswith("#") and "=" in stripped:
            key = stripped.split("=", 1)[0].strip()
            if key in remaining:
                new_lines.append(f"{key}={remaining.pop(key)}")
                continue
        new_lines.append(line)
    for key, value in remaining.items():
        new_lines.append(f"{key}={value}")
    env_path.write_text("\n".join(new_lines) + "\n", encoding="utf-8")


def verify_sample_files(target: PgTarget, sample_size: int = 25) -> dict[str, Any]:
    checks: dict[str, Any] = {}
    queries = {
        "asset_originals": f'SELECT "originalPath" FROM asset WHERE status = \'active\' AND "isOffline" = false ORDER BY "createdAt" DESC LIMIT {sample_size};',
        "asset_files": f"SELECT path FROM asset_file ORDER BY id DESC LIMIT {sample_size};",
        "person_thumbnails": f'SELECT "thumbnailPath" FROM person WHERE "thumbnailPath" IS NOT NULL AND "thumbnailPath" <> \'\' LIMIT {sample_size};',
    }
    for label, sql in queries.items():
        raw = psql_query(target, sql)
        paths = [line.strip() for line in raw.splitlines() if line.strip()]
        existing = sum(1 for p in paths if Path(p).exists())
        missing = [p for p in paths if not Path(p).exists()][:5]
        checks[label] = {
            "checked": len(paths),
            "existing": existing,
            "missing_count": len(paths) - existing,
            "missing_samples": missing,
        }
    return checks


def extract_host_port_bindings(inspect_data: dict[str, Any] | None) -> dict[str, str]:
    if not inspect_data:
        return {}
    bindings: dict[str, str] = {}
    ports = inspect_data.get("NetworkSettings", {}).get("Ports", {}) or {}
    for container_port, entries in ports.items():
        if not entries:
            continue
        first = entries[0]
        host_ip = first.get("HostIp") or "0.0.0.0"
        host_port = first.get("HostPort") or ""
        if host_port:
            bindings[container_port] = f"{host_ip}:{host_port}"
    return bindings


def inspect_source_system(args: argparse.Namespace) -> dict[str, Any]:
    server_inspect = docker_inspect_json(args.source_container) if args.source_container else None
    pg_target = discover_source_pg(
        args.source_pg_container,
        args.source_db_url,
        args.source_db_name,
        args.source_db_user,
    )
    pg_inspect = docker_inspect_json(pg_target.container) if pg_target.container else None
    redis_inspect = docker_inspect_json(getattr(args, "source_redis_container", None) or "immich_redis")

    if args.source_media:
        mount_layout = MountLayout(
            container_media_root=normalize_prefix(args.source_media_prefix or "/data"),
            host_base_path=str(Path(args.source_media).resolve()),
            subdir_host_paths={},
            external_mounts={},
        )
    elif server_inspect:
        mount_layout = parse_docker_mounts(server_inspect, media_location_override=args.source_media_prefix)
    else:
        mount_layout = MountLayout(
            container_media_root=normalize_prefix(args.source_media_prefix or "/data"),
            host_base_path=None,
            subdir_host_paths={},
            external_mounts={},
        )

    http_version = query_http_version(args.source_url) if args.source_url else None
    pg_version = psql_query(pg_target, "SHOW server_version;")
    db_size = psql_query(pg_target, "SELECT pg_size_pretty(pg_database_size(current_database()));")
    extensions = [
        line.strip()
        for line in psql_query(
            pg_target,
            "SELECT extname || '@' || extversion FROM pg_extension WHERE extname IN ('vchord','vectors','vector','earthdistance','cube','pg_trgm','unaccent') ORDER BY 1;",
        ).splitlines()
        if line.strip()
    ]
    counts = collect_db_counts(pg_target)
    db_prefixes = detect_db_path_prefixes(pg_target)
    ext_lib_paths = detect_external_library_paths(pg_target)

    missing_mounts = find_missing_host_mounts(mount_layout)
    return {
        "source_server_container": args.source_container if server_inspect else None,
        "source_server_image": server_inspect.get("Config", {}).get("Image") if server_inspect else None,
        "source_http_version": http_version,
        "source_pg": {
            "label": pg_target.label(),
            "container": pg_target.container,
            "database": pg_target.database,
            "user": pg_target.user,
            "image": pg_inspect.get("Config", {}).get("Image") if pg_inspect else None,
            "server_version": pg_version,
            "db_size": db_size,
            "extensions": extensions,
            "host_ports": extract_host_port_bindings(pg_inspect),
        },
        "source_redis": {
            "container": "immich_redis" if redis_inspect else None,
            "host_ports": extract_host_port_bindings(redis_inspect),
        },
        "mounts": dataclasses.asdict(mount_layout),
        "missing_host_mounts": [{"subdir": s, "host_path": p} for s, p in missing_mounts],
        "db_path_prefixes": db_prefixes,
        "external_library_paths": ext_lib_paths,
        "counts": counts,
    }


def cmd_inspect(args: argparse.Namespace) -> int:
    report = inspect_source_system(args)
    if args.json:
        print(json.dumps(report, indent=2))
        return 0

    print("\n=== Lumina Migration Pre-Flight Inspection (100% READ-ONLY) ===\n")
    ver = report["source_http_version"]
    ver_str = (
        f"v{ver['major']}.{ver['minor']}.{ver['patch']}"
        + (f"-rc.{ver['prerelease']}" if ver.get("prerelease") is not None else "")
        if ver
        else "unreachable/stopped"
    )
    print(f"Source Immich Server : {report['source_server_container'] or 'custom'} ({report['source_server_image'] or 'n/a'}) | API: {ver_str}")
    pg = report["source_pg"]
    print(f"Source PostgreSQL    : {pg['label']} | PG {pg['server_version']} ({pg['image'] or 'custom'}) | Size: {pg['db_size']}")
    print(f"Vector Extensions    : {', '.join(pg['extensions']) or 'none detected'}")

    print("\n--- Data Inventory (Preserved 100% on Migration) ---")
    c = report["counts"]
    print(f"  Users                   : {c.get('users', 0)}")
    print(f"  Assets (Active / Total) : {c.get('assets_active', 0)} / {c.get('assets_total', 0)} ({c.get('photos', 0)} photos, {c.get('videos', 0)} videos)")
    print(f"  Albums                  : {c.get('albums', 0)}")
    print(f"  People (Named / Total)  : {c.get('people_named', 0)} / {c.get('people_total', 0)} ({c.get('faces', 0)} detected faces)")
    print(f"  GPS / Location Assets   : {c.get('locations_exif', 0)}")
    print(f"  Tags / Memories         : {c.get('tags', 0)} tags, {c.get('memories', 0)} memories")
    print(f"  CLIP Smart Embeddings   : {c.get('smart_search_embeddings', 0)}")
    print(f"  External Libraries      : {c.get('external_libraries', 0)}")

    print("\n--- Storage & Path Mapping Analysis ---")
    mounts = report["mounts"]
    base_exists = bool(mounts["host_base_path"] and Path(mounts["host_base_path"]).exists())
    base_status = ""
    if mounts["host_base_path"]:
        base_status = " [host-accessible]" if base_exists else " [VM-ONLY / NOT VISIBLE ON MACOS HOST]"
    print(f"  DB Path Prefixes Found  : {', '.join(report['db_path_prefixes']) or 'none'}")
    print(f"  Container Media Root    : {mounts['container_media_root']}")
    print(f"  Host Base Media Path    : {(mounts['host_base_path'] or '(not detected — pass --source-media)')}{base_status}")
    if mounts["subdir_host_paths"]:
        print("  Split Sub-Mounts Detected:")
        for sub, host_p in sorted(mounts["subdir_host_paths"].items()):
            st = "host-accessible" if Path(host_p).exists() else "VM-ONLY / NOT ON HOST"
            print(f"    - {mounts['container_media_root']}/{sub} -> {host_p} [{st}]")
    if mounts["external_mounts"] or report["external_library_paths"]:
        print("  External Mounts / Library Paths:")
        for dest, host_p in sorted(mounts["external_mounts"].items()):
            print(f"    - {dest} -> {host_p}")
        for ext_p in report["external_library_paths"]:
            print(f"    - DB external importPath: {ext_p}")

    missing_mounts = report.get("missing_host_mounts") or []
    if missing_mounts:
        print("\n  [WARNING] VM-Only Media Mounts Detected:")
        for item in missing_mounts:
            print(f"    - {item['subdir']}: {item['host_path']} does not exist on macOS host (likely Colima/Docker VM mergerfs or VM-only mount).")
        print("    Native macOS Lumina needs host-accessible paths for originals. Before --execute:")
        print("      a) Mount the VM pool onto macOS (SMB/NFS) or consolidate onto a host-visible volume, then pass --source-media / --subdir-map, OR")
        print("      b) Run Lumina server inside Docker using the same VM /data mount while pointing IMMICH_MACHINE_LEARNING_URL to native macOS ML (:3004).")

    iso = load_isolated_defaults()
    free_gib = get_free_space_gib(Path(iso["media_location"]))
    has_vchord = any(ext.startswith("vchord@") for ext in pg["extensions"])
    pg_has_host_port = bool(pg.get("host_ports"))
    redis_has_host_port = bool(report.get("source_redis", {}).get("host_ports"))
    print("\n--- Compatibility Verdict ---")
    print("  Schema Compatibility    : READY (Lumina uses 100% upstream schema + self-bootstrapping lumina_* tables)")
    print(f"  Vector Extension        : {'VectorChord ready' if has_vchord else 'Legacy pgvecto.rs — logical dump into Lumina PG19 VectorChord supported'}")
    print(
        f"  Direct Host DB/Redis    : PG={'exposed ' + str(pg.get('host_ports')) if pg_has_host_port else 'internal-only (Docker network)'} | "
        f"Redis={'exposed ' + str(report.get('source_redis', {}).get('host_ports')) if redis_has_host_port else 'internal-only (Docker network)'}"
    )
    if free_gib is not None:
        space_note = " (LOW — prefer --media-mode symlink or a larger --target-media volume)" if free_gib < 100 else ""
        print(f"  Target Volume Free Space: {free_gib:.1f} GiB at {iso['media_location']}{space_note}")
    if not pg_has_host_port or not redis_has_host_port:
        print("  Note for In-Place Native: clone mode works immediately via docker exec; in-place native cutover needs 127.0.0.1:5432 / 127.0.0.1:6379 bindings or restored Lumina Postgres.")
    print("  Prod Safety             : 0 modifications made to production Immich.")

    print("\n--- Recommended Next Commands ---")
    print("  1) Safe side-by-side test clone into Lumina (:3283) — ZERO changes to prod:")
    print(f"     lumina migrate clone --media-mode hybrid --target-media {shlex.quote(iso['media_location'])} --execute")
    print("  2) Preview in-place cutover plan (dry-run, zero changes):")
    print("     lumina migrate cutover --port 2283")
    print("  3) Or import an official Immich database backup (.sql / .sql.gz):")
    print("     lumina migrate from-backup /path/to/immich-db-backup.sql.gz --source-media /path/to/immich-library --execute")
    print("")
    return 0


def render_cutover_compose_override(pg_service: str = "database", redis_service: str = "redis") -> str:
    return (
        "services:\n"
        f"  {pg_service}:\n"
        "    ports:\n"
        '      - "127.0.0.1:5432:5432"\n'
        f"  {redis_service}:\n"
        "    ports:\n"
        '      - "127.0.0.1:6379:6379"\n'
    )


def render_cutover_env_template(
    unified_media: Path,
    pg_target: PgTarget,
    port: int,
    *,
    pg_port: int = 5432,
    redis_port: int = 6379,
    ml_port: int = 3004,
) -> str:
    return "\n".join(
        [
            "NODE_ENV=production",
            "IMMICH_HOST=0.0.0.0",
            f"IMMICH_PORT={port}",
            f"IMMICH_MEDIA_LOCATION={unified_media}",
            f"UPLOAD_LOCATION={unified_media}",
            "DB_HOSTNAME=127.0.0.1",
            f"DB_PORT={pg_port}",
            f"DB_DATABASE_NAME={pg_target.database}",
            f"DB_USERNAME={pg_target.user}",
            "DB_PASSWORD=<copy-DB_PASSWORD-from-your-existing-immich-.env>",
            "REDIS_HOSTNAME=127.0.0.1",
            f"REDIS_PORT={redis_port}",
            f"IMMICH_MACHINE_LEARNING_URL=http://127.0.0.1:{ml_port}",
            f"IMMICH_CONFIG_MACHINE_LEARNING_URLS=http://127.0.0.1:{ml_port}",
        ]
    ) + "\n"


def render_docker_bridge_compose(
    *,
    server_service: str = "immich-server",
    image_tag: str = "lumina-server:local",
    ml_port: int = 3004,
) -> str:
    ml_url = f"http://host.docker.internal:{ml_port}"
    return (
        "services:\n"
        f"  {server_service}:\n"
        f"    image: {image_tag}\n"
        "    extra_hosts:\n"
        '      - "host.docker.internal:host-gateway"\n'
        "    environment:\n"
        f'      IMMICH_MACHINE_LEARNING_URL: "{ml_url}"\n'
        f'      IMMICH_CONFIG_MACHINE_LEARNING_URLS: "{ml_url}"\n'
    )


def build_remaps(
    source_prefixes: list[str],
    target_media: Path,
    mount_layout: MountLayout,
    extra_remaps: list[str] | None,
) -> list[tuple[str, str]]:
    remaps: list[tuple[str, str]] = []
    target_norm = normalize_prefix(str(target_media.resolve()))
    prefixes = source_prefixes or [mount_layout.container_media_root]
    for prefix in prefixes:
        norm = normalize_prefix(prefix)
        if norm and norm != target_norm:
            remaps.append((norm, target_norm))
    for container_ext, host_ext in mount_layout.external_mounts.items():
        c_norm = normalize_prefix(container_ext)
        h_norm = normalize_prefix(host_ext)
        if c_norm and h_norm and c_norm != h_norm:
            remaps.append((c_norm, h_norm))
    remaps.extend(parse_remap_pairs(extra_remaps))
    deduped: list[tuple[str, str]] = []
    seen: set[tuple[str, str]] = set()
    for pair in remaps:
        if pair not in seen:
            seen.add(pair)
            deduped.append(pair)
    return deduped


def create_migration_workspace(kind: str) -> tuple[str, Path]:
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    mig_id = f"{stamp}-{kind}"
    mig_dir = MIGRATIONS_DIR / mig_id
    return mig_id, mig_dir


def resolve_target_isolated_pg(args: argparse.Namespace) -> PgTarget:
    iso = load_isolated_defaults()
    if getattr(args, "target_db_url", None):
        return PgTarget(
            db_url=args.target_db_url,
            database=args.target_db_name or iso["db_name"],
            user=args.target_db_user or iso["db_user"],
        )
    return PgTarget(
        container=args.target_pg_container or DEFAULT_ISOLATED_PG_CONTAINER,
        database=args.target_db_name or iso["db_name"],
        user=args.target_db_user or iso["db_user"],
    )


def cmd_clone(args: argparse.Namespace) -> int:
    iso = load_isolated_defaults()
    source_pg = discover_source_pg(
        args.source_pg_container,
        args.source_db_url,
        args.source_db_name,
        args.source_db_user,
    )
    target_pg = resolve_target_isolated_pg(args)
    assert_distinct_source_and_target(source_pg, target_pg)

    server_inspect = docker_inspect_json(args.source_container) if args.source_container else None
    if args.source_media:
        mount_layout = MountLayout(
            container_media_root=normalize_prefix(args.source_media_prefix or "/data"),
            host_base_path=str(Path(args.source_media).resolve()),
            subdir_host_paths={},
            external_mounts={},
        )
    elif server_inspect:
        mount_layout = parse_docker_mounts(server_inspect, media_location_override=args.source_media_prefix)
    else:
        raise RuntimeError("Could not detect source media mounts. Pass --source-media <host-dir>.")

    mount_layout = apply_subdir_overrides(mount_layout, parse_subdir_maps(args.subdir_map))
    merge_sources = list(args.merge_source or [])
    missing_mounts = find_missing_host_mounts(mount_layout)
    missing_critical: list[tuple[str, str]] = []
    for s, p in missing_mounts:
        if s in ORIGINAL_SUBDIRS:
            if merge_sources and resolve_merge_branch_paths(merge_sources, s):
                continue
            missing_critical.append((s, p))

    target_media = Path(args.target_media or iso["media_location"]).expanduser().resolve()
    free_gib = get_free_space_gib(target_media)
    source_prefixes = detect_db_path_prefixes(source_pg)
    remaps = build_remaps(source_prefixes, target_media, mount_layout, args.remap)
    source_counts = collect_db_counts(source_pg)

    mig_id, mig_dir = create_migration_workspace("clone")
    planned_media_actions = prepare_media_layout(
        mount_layout, target_media, args.media_mode, dry_run=True, merge_sources=merge_sources
    )

    print(f"\n=== Lumina Safe Clone Migration ({'EXECUTE' if args.execute else 'DRY-RUN'}) ===")
    print(f"  Migration ID  : {mig_id}")
    print(f"  Source DB     : {source_pg.label()} (READ-ONLY — NEVER MODIFIED)")
    print(f"  Target DB     : {target_pg.label()}")
    print(f"  Media Mode    : {args.media_mode}")
    print(f"  Target Media  : {target_media}" + (f" ({free_gib:.1f} GiB free)" if free_gib is not None else ""))
    print(f"  Source Counts : {source_counts.get('assets_active', 0)} active assets, {source_counts.get('albums', 0)} albums, {source_counts.get('people_named', 0)} named people, {source_counts.get('locations_exif', 0)} GPS assets")
    print("  DB Path Rewrites:")
    for src_p, dst_p in remaps:
        print(f"    - {src_p} -> {dst_p}")
    print("  Media Plan:")
    for act in planned_media_actions:
        print(f"    - {act['subdir']:14s}: {act['action']:16s} {act['source']} -> {act['target']}")
    if missing_critical:
        print("\n  [BLOCKER] Source original media paths are NOT accessible on the macOS host:")
        for sub, path_str in missing_critical:
            print(f"    - {sub}: {path_str}")
        print("    Pass --source-media <host-dir> or --subdir-map library=<host-dir> --subdir-map upload=<host-dir> (or mount the VM mergerfs share on macOS).")
    if free_gib is not None and free_gib < 100 and args.media_mode in ("hybrid", "copy"):
        print(f"\n  [WARNING] Only {free_gib:.1f} GiB free on target volume for --media-mode {args.media_mode}. Consider --media-mode symlink or a larger --target-media volume.")

    if not args.execute:
        print("\n[DRY-RUN] No changes were made. Re-run with --execute to perform this clone.")
        return 0

    if missing_critical and not args.allow_missing_media:
        raise RuntimeError(
            "Refusing to execute clone with inaccessible source library/upload paths on host. "
            "Mount the source pool on macOS or pass --source-media / --subdir-map (or --allow-missing-media to override)."
        )

    mig_dir.mkdir(parents=True, exist_ok=True)
    log_info("1/7 Taking automatic rollback snapshot of existing Lumina target DB...")
    target_backup_gz = mig_dir / "target-pre-backup.sql.gz"
    try:
        dump_postgres_to_gzip(target_pg, target_backup_gz)
        log_ok(f"Target pre-migration backup saved to {target_backup_gz}")
    except RuntimeError as exc:
        log_warn(f"Could not back up pre-existing target DB (may be fresh): {exc}")
        target_backup_gz = Path("")

    log_info("2/7 Taking read-only pg_dump from source Immich DB...")
    source_dump_gz = mig_dir / "source-dump.sql.gz"
    dumped_bytes = dump_postgres_to_gzip(source_pg, source_dump_gz)
    log_ok(f"Source DB dumped cleanly ({dumped_bytes / (1024 * 1024):.1f} MiB uncompressed)")

    log_info("3/7 Stopping Lumina isolated native server before DB restore (prod untouched)...")
    run_cmd([str(IMMICH_MACOS_SH), "stop-server"], check=False, capture=False)

    log_info("4/7 Restoring source DB dump into isolated Lumina Postgres...")
    restore_dump_to_postgres(source_dump_gz, target_pg)
    log_ok("Database restored into Lumina target.")

    log_info(f"5/7 Preparing media directory ({args.media_mode}) at {target_media}...")
    media_actions = prepare_media_layout(
        mount_layout, target_media, args.media_mode, dry_run=False, merge_sources=merge_sources
    )
    log_ok("Media layout ready.")

    log_info("6/7 Rewriting DB path prefixes atomically...")
    existing_cols = get_existing_columns(target_pg)
    forward_sql = generate_path_rewrite_sql(remaps, existing_cols, clear_integrity_report=True)
    reverse_sql = generate_path_rewrite_sql([(dst, src) for src, dst in reversed(remaps)], existing_cols, clear_integrity_report=True)
    (mig_dir / "forward-path-rewrite.sql").write_text(forward_sql, encoding="utf-8")
    (mig_dir / "reverse-path-rewrite.sql").write_text(reverse_sql, encoding="utf-8")
    psql_execute_script(target_pg, forward_sql)
    log_ok("All DB path prefixes updated cleanly.")

    env_backup = mig_dir / "env.isolated.bak"
    if ENV_ISOLATED_PATH.is_file():
        shutil.copy2(ENV_ISOLATED_PATH, env_backup)
    update_env_file(
        ENV_ISOLATED_PATH,
        {
            "IMMICH_MEDIA_LOCATION": str(target_media),
            "UPLOAD_LOCATION": str(target_media),
            "DB_DATABASE_NAME": target_pg.database,
            "DB_USERNAME": target_pg.user,
        },
    )

    log_info("7/7 Starting Lumina stack and verifying migrated library...")
    run_cmd([str(IMMICH_MACOS_SH), "start"], capture=False)

    target_counts = collect_db_counts(target_pg)
    file_checks = verify_sample_files(target_pg)
    manifest = {
        "migration_id": mig_id,
        "kind": "clone",
        "timestamp_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
        "source_pg": dataclasses.asdict(source_pg),
        "target_pg": dataclasses.asdict(target_pg),
        "media_mode": args.media_mode,
        "target_media": str(target_media),
        "remaps": remaps,
        "media_actions": media_actions,
        "source_counts": source_counts,
        "target_counts": target_counts,
        "file_checks": file_checks,
        "target_pre_backup": str(target_backup_gz) if target_backup_gz else None,
        "env_backup": str(env_backup) if env_backup.is_file() else None,
    }
    (mig_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    print_verification_summary(source_counts, target_counts, file_checks, mig_id)
    return 0


def cmd_from_backup(args: argparse.Namespace) -> int:
    dump_path = Path(args.dump).expanduser().resolve()
    if not dump_path.is_file():
        raise FileNotFoundError(f"Backup dump not found: {dump_path}")

    iso = load_isolated_defaults()
    target_pg = resolve_target_isolated_pg(args)
    target_media = Path(args.target_media or iso["media_location"]).expanduser().resolve()
    source_media = Path(args.source_media).expanduser().resolve() if args.source_media else None

    mig_id, mig_dir = create_migration_workspace("from-backup")
    print(f"\n=== Lumina Backup Import ({'EXECUTE' if args.execute else 'DRY-RUN'}) ===")
    print(f"  Migration ID  : {mig_id}")
    print(f"  Backup Dump   : {dump_path}")
    print(f"  Target DB     : {target_pg.label()}")
    print(f"  Source Media  : {source_media or '(already in target-media)'}")
    print(f"  Target Media  : {target_media}")
    print(f"  Media Mode    : {args.media_mode}")

    if not args.execute:
        print("\n[DRY-RUN] No changes were made. Re-run with --execute to import this backup.")
        return 0

    mig_dir.mkdir(parents=True, exist_ok=True)
    target_backup_gz = mig_dir / "target-pre-backup.sql.gz"
    try:
        dump_postgres_to_gzip(target_pg, target_backup_gz)
    except RuntimeError:
        target_backup_gz = Path("")

    run_cmd([str(IMMICH_MACOS_SH), "stop-server"], check=False, capture=False)
    restore_dump_to_postgres(dump_path, target_pg)

    if args.merge_source or (source_media and source_media != target_media):
        layout = MountLayout(
            container_media_root=normalize_prefix(args.source_media_prefix or "/data"),
            host_base_path=str(source_media) if source_media else None,
            subdir_host_paths={},
            external_mounts={},
        )
        media_actions = prepare_media_layout(
            layout,
            target_media,
            args.media_mode,
            dry_run=False,
            merge_sources=list(args.merge_source or []),
        )
    else:
        ensure_immich_markers(target_media)
        media_actions = []

    detected_prefixes = detect_db_path_prefixes(target_pg)
    empty_layout = MountLayout(
        container_media_root=normalize_prefix(args.source_media_prefix or "/data"),
        host_base_path=str(source_media or target_media),
        subdir_host_paths={},
        external_mounts={},
    )
    remaps = build_remaps(detected_prefixes, target_media, empty_layout, args.remap)
    existing_cols = get_existing_columns(target_pg)
    forward_sql = generate_path_rewrite_sql(remaps, existing_cols, clear_integrity_report=True)
    reverse_sql = generate_path_rewrite_sql([(dst, src) for src, dst in reversed(remaps)], existing_cols, clear_integrity_report=True)
    (mig_dir / "forward-path-rewrite.sql").write_text(forward_sql, encoding="utf-8")
    (mig_dir / "reverse-path-rewrite.sql").write_text(reverse_sql, encoding="utf-8")
    psql_execute_script(target_pg, forward_sql)

    env_backup = mig_dir / "env.isolated.bak"
    if ENV_ISOLATED_PATH.is_file():
        shutil.copy2(ENV_ISOLATED_PATH, env_backup)
    update_env_file(
        ENV_ISOLATED_PATH,
        {
            "IMMICH_MEDIA_LOCATION": str(target_media),
            "UPLOAD_LOCATION": str(target_media),
        },
    )

    run_cmd([str(IMMICH_MACOS_SH), "start"], capture=False)
    target_counts = collect_db_counts(target_pg)
    file_checks = verify_sample_files(target_pg)
    manifest = {
        "migration_id": mig_id,
        "kind": "from-backup",
        "timestamp_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
        "dump_path": str(dump_path),
        "target_pg": dataclasses.asdict(target_pg),
        "target_media": str(target_media),
        "remaps": remaps,
        "media_actions": media_actions,
        "target_counts": target_counts,
        "file_checks": file_checks,
        "target_pre_backup": str(target_backup_gz) if target_backup_gz else None,
        "env_backup": str(env_backup) if env_backup.is_file() else None,
    }
    (mig_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    print_verification_summary(None, target_counts, file_checks, mig_id)
    return 0


def cmd_cutover(args: argparse.Namespace) -> int:
    source_pg = discover_source_pg(
        args.source_pg_container,
        args.source_db_url,
        args.source_db_name,
        args.source_db_user,
    )
    server_inspect = docker_inspect_json(args.source_container) if args.source_container else None
    if args.source_media:
        mount_layout = MountLayout(
            container_media_root=normalize_prefix(args.source_media_prefix or "/data"),
            host_base_path=str(Path(args.source_media).resolve()),
            subdir_host_paths={},
            external_mounts={},
        )
    elif server_inspect:
        mount_layout = parse_docker_mounts(server_inspect, media_location_override=args.source_media_prefix)
    else:
        raise RuntimeError("Could not detect source mounts. Pass --source-media <host-dir>.")

    mount_layout = apply_subdir_overrides(mount_layout, parse_subdir_maps(args.subdir_map))
    missing_mounts = find_missing_host_mounts(mount_layout)
    missing_critical = [(s, p) for s, p in missing_mounts if s in ORIGINAL_SUBDIRS]

    unified_media = Path(args.target_media or f"{Path.home()}/lumina-production-media").expanduser().resolve()
    source_prefixes = detect_db_path_prefixes(source_pg)
    remaps = build_remaps(source_prefixes, unified_media, mount_layout, args.remap)
    source_counts = collect_db_counts(source_pg)
    pg_inspect = docker_inspect_json(source_pg.container) if source_pg.container else None
    redis_inspect = docker_inspect_json("immich_redis")
    pg_host_ports = extract_host_port_bindings(pg_inspect)
    redis_host_ports = extract_host_port_bindings(redis_inspect)
    needs_port_override = (bool(pg_inspect) and not pg_host_ports) or (bool(redis_inspect) and not redis_host_ports)
    mig_id, mig_dir = create_migration_workspace("cutover")
    planned_links = prepare_media_layout(mount_layout, unified_media, "symlink", dry_run=True)

    print(f"\n=== Lumina In-Place Cutover Plan ({'EXECUTE' if args.execute else 'DRY-RUN'}) ===")
    print(f"  Migration ID       : {mig_id}")
    print(f"  Database (In-Place): {source_pg.label()}")
    print(f"  Unified Media Root : {unified_media} (zero-copy symlinks to existing host mounts)")
    print(f"  Lumina Bind Port   : {args.port}")
    print(f"  Stop Stock Server  : {bool(args.stop_source)}")
    print(f"  Host DB/Redis Ports: PG={pg_host_ports or 'internal-only'} | Redis={redis_host_ports or 'internal-only'}")
    if needs_port_override:
        print("  Port Override File : will emit docker-compose.lumina-ports.yml (127.0.0.1:5432 & 127.0.0.1:6379) + env.production.template")
    print(f"  Data Preserved     : {source_counts.get('assets_active', 0)} active assets, {source_counts.get('albums', 0)} albums, {source_counts.get('people_named', 0)} named people, {source_counts.get('locations_exif', 0)} GPS assets")
    print("  Atomic DB Path Rewrites (reversible via rollback):")
    for src_p, dst_p in remaps:
        print(f"    - {src_p} -> {dst_p}")
    print("  Zero-Copy Media Links:")
    for act in planned_links:
        print(f"    - {act['subdir']:14s}: {act['action']:16s} {act['source']} -> {act['target']}")
    if missing_critical:
        print("\n  [BLOCKER] Source original media paths are NOT accessible on the macOS host:")
        for sub, path_str in missing_critical:
            print(f"    - {sub}: {path_str}")
        print("    Mount the VM pool onto macOS or pass --source-media / --subdir-map before running cutover --execute.")

    if not args.execute:
        print("\n[DRY-RUN] Production Immich was NOT touched. Re-run with --execute when ready to cut over.")
        return 0

    if missing_critical and not args.allow_missing_media:
        raise RuntimeError(
            "Refusing to execute in-place cutover with inaccessible source library/upload paths on host. "
            "Mount the source pool on macOS or pass --source-media / --subdir-map (or --allow-missing-media to override)."
        )

    mig_dir.mkdir(parents=True, exist_ok=True)
    log_info("1/5 Saving full pre-cutover pg_dump safety snapshot...")
    backup_gz = mig_dir / "pre-cutover-backup.sql.gz"
    dumped_bytes = dump_postgres_to_gzip(source_pg, backup_gz)
    log_ok(f"Pre-cutover backup saved ({dumped_bytes / (1024 * 1024):.1f} MiB) -> {backup_gz}")

    if args.stop_source and server_inspect:
        log_info(f"2/5 Stopping stock server container ({args.source_container}) before rewriting paths...")
        run_cmd(["docker", "stop", args.source_container], capture=False)
    else:
        log_warn("2/5 --stop-source not set: ensure stock immich_server is stopped before serving live writes.")

    log_info(f"3/5 Creating zero-copy unified media view at {unified_media}...")
    media_actions = prepare_media_layout(mount_layout, unified_media, "symlink", dry_run=False)

    log_info("4/5 Applying atomic DB path-prefix rewrite + saving reverse rollback SQL...")
    existing_cols = get_existing_columns(source_pg)
    forward_sql = generate_path_rewrite_sql(remaps, existing_cols, clear_integrity_report=True)
    reverse_sql = generate_path_rewrite_sql([(dst, src) for src, dst in reversed(remaps)], existing_cols, clear_integrity_report=True)
    (mig_dir / "forward-path-rewrite.sql").write_text(forward_sql, encoding="utf-8")
    (mig_dir / "reverse-path-rewrite.sql").write_text(reverse_sql, encoding="utf-8")
    psql_execute_script(source_pg, forward_sql)

    compose_override_path: Path | None = None
    if needs_port_override:
        compose_override_path = mig_dir / "docker-compose.lumina-ports.yml"
        compose_override_path.write_text(render_cutover_compose_override(), encoding="utf-8")
    env_template_path = mig_dir / "env.production.template"
    env_template_path.write_text(render_cutover_env_template(unified_media, source_pg, args.port), encoding="utf-8")

    file_checks = verify_sample_files(source_pg)
    manifest = {
        "migration_id": mig_id,
        "kind": "cutover",
        "timestamp_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
        "source_server_container": args.source_container if server_inspect else None,
        "target_pg": dataclasses.asdict(source_pg),
        "target_media": str(unified_media),
        "remaps": remaps,
        "media_actions": media_actions,
        "pre_cutover_backup": str(backup_gz),
        "reverse_sql": str(mig_dir / "reverse-path-rewrite.sql"),
        "compose_override": str(compose_override_path) if compose_override_path else None,
        "env_template": str(env_template_path),
        "source_counts": source_counts,
        "file_checks": file_checks,
    }
    (mig_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    log_info("5/5 Cutover DB & media preparation complete!")
    print_verification_summary(source_counts, collect_db_counts(source_pg), file_checks, mig_id)
    if compose_override_path:
        print(f"Loopback PG/Redis Compose override written to:\n  {compose_override_path}")
    print(f"Native Lumina env template written to:\n  {env_template_path}")
    print(f"Rollback command if ever needed:\n  lumina migrate rollback {mig_id} --execute\n")
    return 0


def cmd_rollback(args: argparse.Namespace) -> int:
    mig_dir = MIGRATIONS_DIR / args.migration_id
    manifest_path = mig_dir / "manifest.json"
    if not manifest_path.is_file():
        raise FileNotFoundError(f"Migration manifest not found: {manifest_path}")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    kind = manifest["kind"]
    pg_data = manifest["target_pg"]
    target_pg = PgTarget(**pg_data)

    print(f"\n=== Lumina Migration Rollback ({'EXECUTE' if args.execute else 'DRY-RUN'}) ===")
    print(f"  Migration ID       : {args.migration_id} ({kind})")
    print(f"  Target DB          : {target_pg.label()}")
    print(f"  Full DB Restore    : {bool(args.full_db_restore)}")
    print(f"  Drop lumina_* tabs : {bool(args.drop_lumina_tables)}")

    if not args.execute:
        print("\n[DRY-RUN] No changes made. Re-run with --execute to roll back.")
        return 0

    if kind in ("clone", "from-backup"):
        run_cmd([str(IMMICH_MACOS_SH), "stop-server"], check=False, capture=False)
        backup = manifest.get("target_pre_backup")
        if backup and Path(backup).is_file():
            log_info(f"Restoring pre-migration isolated DB snapshot from {backup}...")
            restore_dump_to_postgres(Path(backup), target_pg)
        env_bak = manifest.get("env_backup")
        if env_bak and Path(env_bak).is_file():
            shutil.copy2(env_bak, ENV_ISOLATED_PATH)
        run_cmd([str(IMMICH_MACOS_SH), "start"], capture=False)
        log_ok(f"Rolled back {kind} migration {args.migration_id}.")
        return 0

    if args.full_db_restore:
        backup = manifest.get("pre_cutover_backup")
        if not backup or not Path(backup).is_file():
            raise FileNotFoundError("Pre-cutover backup dump is missing.")
        log_info(f"Restoring full pre-cutover DB dump from {backup}...")
        restore_dump_to_postgres(Path(backup), target_pg)
    else:
        rev_sql_path = Path(manifest["reverse_sql"])
        log_info(f"Applying reverse DB path-prefix SQL from {rev_sql_path}...")
        psql_execute_script(target_pg, rev_sql_path.read_text(encoding="utf-8"))

    if args.drop_lumina_tables:
        drop_sql = "BEGIN;\n" + "\n".join(f"DROP TABLE IF EXISTS {t};" for t in LUMINA_TABLES) + "\nCOMMIT;\n"
        psql_execute_script(target_pg, drop_sql)
        log_ok("Dropped lumina_* extension tables.")

    log_ok(f"Cutover rollback complete for {args.migration_id}. You can now restart stock Immich safely.")
    return 0


def cmd_docker_bridge(args: argparse.Namespace) -> int:
    server_inspect = docker_inspect_json(args.source_container) if args.source_container else None
    labels = (server_inspect or {}).get("Config", {}).get("Labels", {}) or {}
    detected_service = args.service_name or labels.get("com.docker.compose.service") or "immich-server"
    detected_compose_file = labels.get("com.docker.compose.project.config_files") or "docker-compose.yml"
    detected_image = (server_inspect or {}).get("Config", {}).get("Image") or "ghcr.io/immich-app/immich-server:v4"

    compose_yaml = render_docker_bridge_compose(
        server_service=detected_service,
        image_tag=args.image_tag,
        ml_port=args.ml_port,
    )
    mig_id, mig_dir = create_migration_workspace("docker-bridge")
    override_path = mig_dir / "docker-compose.lumina-bridge.yml"

    print(f"\n=== Lumina Docker-Bridge Generator ({'EXECUTE' if args.execute else 'DRY-RUN'}) ===")
    print(f"  Migration ID        : {mig_id}")
    print(f"  Detected Container  : {args.source_container} ({detected_image})")
    print(f"  Compose Service     : {detected_service}")
    print(f"  Existing Compose    : {detected_compose_file}")
    print(f"  Lumina Image Tag    : {args.image_tag}")
    print(f"  Native Apple ML URL : http://host.docker.internal:{args.ml_port}")
    print("  DB / Media Changes  : ZERO (keeps existing /data, mergerfs mounts, Postgres, and Redis intact)")
    print("\n--- Generated Override Preview ---")
    print(compose_yaml.rstrip())

    if not args.execute:
        print("\n[DRY-RUN] No files written and production Immich was NOT touched. Re-run with --execute to write the override file.")
        return 0

    mig_dir.mkdir(parents=True, exist_ok=True)
    override_path.write_text(compose_yaml, encoding="utf-8")
    manifest = {
        "migration_id": mig_id,
        "kind": "docker-bridge",
        "timestamp_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
        "source_server_container": args.source_container if server_inspect else None,
        "source_server_image": detected_image,
        "compose_service": detected_service,
        "override_path": str(override_path),
        "image_tag": args.image_tag,
        "ml_port": args.ml_port,
    }
    (mig_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    log_ok(f"Wrote Compose bridge override to {override_path}")
    print("\nNext steps (when YOU are ready to switch):")
    print(f"  1) Start native Apple Silicon ML: lumina start-ml")
    print(f"  2) Build Lumina server image:     docker build -f docker/Dockerfile -t {args.image_tag} .")
    print(f"  3) Swap server container only:    docker compose -f {shlex.quote(detected_compose_file)} -f {shlex.quote(str(override_path))} up -d {detected_service}")
    print(f"  4) Instant rollback anytime:      docker compose -f {shlex.quote(detected_compose_file)} up -d {detected_service}\n")
    return 0


def cmd_verify(args: argparse.Namespace) -> int:
    target_pg = resolve_target_isolated_pg(args)
    counts = collect_db_counts(target_pg)
    file_checks = verify_sample_files(target_pg, sample_size=args.sample_size)
    if args.json:
        print(json.dumps({"target_pg": target_pg.label(), "counts": counts, "file_checks": file_checks}, indent=2))
        return 0
    print_verification_summary(None, counts, file_checks, "live-verify")
    return 0


def print_verification_summary(
    source_counts: dict[str, int] | None,
    target_counts: dict[str, int],
    file_checks: dict[str, Any],
    mig_id: str,
) -> None:
    print(f"\n=== Migration Verification Summary ({mig_id}) ===")
    for key, _ in COUNT_QUERIES:
        t_val = target_counts.get(key, -1)
        if source_counts is not None:
            s_val = source_counts.get(key, -1)
            status = "MATCH" if s_val == t_val else f"DIFF (src={s_val}, dst={t_val})"
            print(f"  {key:24s}: {t_val:8d}  [{status}]")
        else:
            print(f"  {key:24s}: {t_val:8d}")
    print("\n--- Sample File Readability on Disk ---")
    for label, stats in file_checks.items():
        print(f"  {label:20s}: {stats['existing']}/{stats['checked']} readable (missing: {stats['missing_count']})")
        for sample in stats["missing_samples"]:
            print(f"    missing: {sample}")
    print("")


def add_source_args(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--source-container", default=DEFAULT_SOURCE_SERVER_CONTAINER)
    parser.add_argument("--source-pg-container", default=DEFAULT_SOURCE_PG_CONTAINER)
    parser.add_argument("--source-db-url", default=None)
    parser.add_argument("--source-db-name", default=None)
    parser.add_argument("--source-db-user", default=None)
    parser.add_argument("--source-media", default=None)
    parser.add_argument("--source-media-prefix", default=None)
    parser.add_argument("--source-url", default=DEFAULT_SOURCE_URL)


def add_target_args(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--target-pg-container", default=None)
    parser.add_argument("--target-db-url", default=None)
    parser.add_argument("--target-db-name", default=None)
    parser.add_argument("--target-db-user", default=None)
    parser.add_argument("--target-media", default=None)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="lumina migrate",
        description="Safe, reversible migration from official Immich to Lumina (Apple Silicon).",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_inspect = sub.add_parser("inspect", help="Read-only pre-flight audit of a running official Immich server")
    add_source_args(p_inspect)
    p_inspect.add_argument("--json", action="store_true")
    p_inspect.set_defaults(func=cmd_inspect)

    p_clone = sub.add_parser("clone", help="Non-destructive side-by-side clone from official Immich into isolated Lumina")
    add_source_args(p_clone)
    add_target_args(p_clone)
    p_clone.add_argument("--media-mode", choices=("hybrid", "symlink", "copy"), default="hybrid")
    p_clone.add_argument("--merge-source", action="append", default=[], help="Repeatable host media root to union-symlink into library/ and upload/ (multi-drive zero-copy)")
    p_clone.add_argument("--subdir-map", action="append", default=[], help="Override host path for a media subdir (e.g. library=/Volumes/Photos/library)")
    p_clone.add_argument("--remap", action="append", default=[], help="Extra path prefix remap /old=/new")
    p_clone.add_argument("--allow-missing-media", action="store_true", help="Allow executing even if library/upload source paths are not visible on host")
    p_clone.add_argument("--execute", action="store_true", help="Execute migration (defaults to dry-run)")
    p_clone.set_defaults(func=cmd_clone)

    p_backup = sub.add_parser("from-backup", help="Import an official Immich .sql or .sql.gz dump into Lumina")
    p_backup.add_argument("dump", help="Path to official Immich .sql or .sql.gz database dump")
    add_target_args(p_backup)
    p_backup.add_argument("--source-media", default=None)
    p_backup.add_argument("--source-media-prefix", default=None)
    p_backup.add_argument("--merge-source", action="append", default=[], help="Repeatable host media root to union-symlink into library/ and upload/")
    p_backup.add_argument("--media-mode", choices=("hybrid", "symlink", "copy"), default="hybrid")
    p_backup.add_argument("--remap", action="append", default=[])
    p_backup.add_argument("--execute", action="store_true")
    p_backup.set_defaults(func=cmd_from_backup)

    p_cutover = sub.add_parser("cutover", help="In-place replacement of official Immich with Lumina (same DB & media)")
    add_source_args(p_cutover)
    p_cutover.add_argument("--target-media", default=None, help="Unified zero-copy symlink root on host")
    p_cutover.add_argument("--port", type=int, default=2283)
    p_cutover.add_argument("--subdir-map", action="append", default=[], help="Override host path for a media subdir (e.g. library=/Volumes/Photos/library)")
    p_cutover.add_argument("--remap", action="append", default=[])
    p_cutover.add_argument("--stop-source", action="store_true", help="Stop stock immich_server container before rewriting paths")
    p_cutover.add_argument("--allow-missing-media", action="store_true", help="Allow executing even if library/upload source paths are not visible on host")
    p_cutover.add_argument("--execute", action="store_true")
    p_cutover.set_defaults(func=cmd_cutover)

    p_bridge = sub.add_parser("docker-bridge", help="Generate zero-rewrite Compose override keeping VM mergerfs/mounts + native Apple Silicon ML")
    p_bridge.add_argument("--source-container", default=DEFAULT_SOURCE_SERVER_CONTAINER)
    p_bridge.add_argument("--service-name", default=None)
    p_bridge.add_argument("--image-tag", default="lumina-server:local")
    p_bridge.add_argument("--ml-port", type=int, default=3004)
    p_bridge.add_argument("--execute", action="store_true", help="Write override file into .immich-migrations/ (never modifies running containers)")
    p_bridge.set_defaults(func=cmd_docker_bridge)

    p_rollback = sub.add_parser("rollback", help="Roll back a previous Lumina migration by ID")
    p_rollback.add_argument("migration_id")
    p_rollback.add_argument("--full-db-restore", action="store_true")
    p_rollback.add_argument("--drop-lumina-tables", action="store_true")
    p_rollback.add_argument("--execute", action="store_true")
    p_rollback.set_defaults(func=cmd_rollback)

    p_verify = sub.add_parser("verify", help="Verify DB row counts and sample media file readability on disk")
    add_target_args(p_verify)
    p_verify.add_argument("--sample-size", type=int, default=25)
    p_verify.add_argument("--json", action="store_true")
    p_verify.set_defaults(func=cmd_verify)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return args.func(args)
    except subprocess.CalledProcessError as exc:
        detail = (exc.stderr or "").strip()
        log_err(f"{exc}\n{detail}" if detail else str(exc))
        return 1
    except Exception as exc:
        log_err(str(exc))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
