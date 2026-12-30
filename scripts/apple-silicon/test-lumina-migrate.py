#!/usr/bin/env python3
from __future__ import annotations

import importlib.util
import tempfile
import unittest
from pathlib import Path

MODULE_PATH = Path(__file__).resolve().parent / "lumina-migrate.py"
SPEC = importlib.util.spec_from_file_location("lumina_migrate", MODULE_PATH)
assert SPEC and SPEC.loader
lm = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(lm)


class LuminaMigrateUnitTests(unittest.TestCase):
    def test_parse_docker_mounts_split_and_external(self) -> None:
        inspect_payload = {
            "Config": {"Env": ["IMMICH_MEDIA_LOCATION=/data", "NODE_ENV=production"]},
            "Mounts": [
                {"Type": "bind", "Source": "/mnt/pool", "Destination": "/data"},
                {"Type": "bind", "Source": "/nvme/thumbs", "Destination": "/data/thumbs"},
                {"Type": "bind", "Source": "/nvme/encoded-video", "Destination": "/data/encoded-video"},
                {"Type": "bind", "Source": "/nvme/profile", "Destination": "/data/profile"},
                {"Type": "bind", "Source": "/nvme/backups", "Destination": "/data/backups"},
                {"Type": "bind", "Source": "/nas/family-photos", "Destination": "/external/family"},
                {"Type": "bind", "Source": "/tmp/cache", "Destination": "/cache"},
            ],
        }
        layout = lm.parse_docker_mounts(inspect_payload)
        self.assertEqual(layout.container_media_root, "/data")
        self.assertEqual(layout.host_base_path, "/mnt/pool")
        self.assertEqual(layout.resolve_subdir_host_path("library"), "/mnt/pool/library")
        self.assertEqual(layout.resolve_subdir_host_path("upload"), "/mnt/pool/upload")
        self.assertEqual(layout.resolve_subdir_host_path("thumbs"), "/nvme/thumbs")
        self.assertEqual(layout.resolve_subdir_host_path("encoded-video"), "/nvme/encoded-video")
        self.assertEqual(layout.external_mounts, {"/external/family": "/nas/family-photos"})

    def test_parse_docker_mounts_legacy_upload_root(self) -> None:
        inspect_payload = {
            "Config": {"Env": []},
            "Mounts": [{"Type": "bind", "Source": "/host/immich-library", "Destination": "/usr/src/app/upload"}],
        }
        layout = lm.parse_docker_mounts(inspect_payload)
        self.assertEqual(layout.container_media_root, "/usr/src/app/upload")
        self.assertEqual(layout.host_base_path, "/host/immich-library")

    def test_sanitize_dump_line(self) -> None:
        self.assertIsNone(lm.sanitize_dump_line("\\restrict abcdef123\n"))
        self.assertIsNone(lm.sanitize_dump_line("\\unrestrict abcdef123\n"))
        self.assertIsNone(lm.sanitize_dump_line("DROP EXTENSION IF EXISTS vchord;\n"))
        self.assertIsNone(lm.sanitize_dump_line("CREATE SCHEMA public;\n"))
        self.assertIsNone(lm.sanitize_dump_line("DROP SCHEMA public;\n"))
        rewritten = lm.sanitize_dump_line("SELECT pg_catalog.set_config('search_path', '', false);\n")
        self.assertEqual(rewritten, "SELECT pg_catalog.set_config('search_path', 'public, pg_catalog', true);\n")
        normal = "INSERT INTO asset (id) VALUES ('abc');\n"
        self.assertEqual(lm.sanitize_dump_line(normal), normal)

    def test_generate_path_rewrite_sql_quotes_and_filtering(self) -> None:
        existing_cols = {
            ("asset", "originalPath"),
            ("asset_file", "path"),
            ("person", "thumbnailPath"),
            ("library", "importPaths"),
            ("integrity_report", "path"),
        }
        sql = lm.generate_path_rewrite_sql([("/data/", "/host/O'Brien/lumina/")], existing_cols)
        self.assertIn("BEGIN;", sql)
        self.assertIn("COMMIT;", sql)
        self.assertIn("DELETE FROM integrity_report;", sql)
        self.assertIn("'/host/O''Brien/lumina/'", sql)
        self.assertIn('UPDATE "asset" SET "originalPath"', sql)
        self.assertIn('UPDATE "asset_file" SET "path"', sql)
        self.assertIn('UPDATE "person" SET "thumbnailPath"', sql)
        self.assertIn('UPDATE "library" SET "importPaths"', sql)
        self.assertNotIn('UPDATE "move"', sql)

    def test_assert_distinct_source_and_target(self) -> None:
        a = lm.PgTarget(container="immich_postgres", database="immich", user="postgres")
        b = lm.PgTarget(container="immich_postgres", database="immich", user="postgres")
        c = lm.PgTarget(container="immich_exp_postgres", database="immich_exp", user="postgres")
        with self.assertRaises(ValueError):
            lm.assert_distinct_source_and_target(a, b)
        lm.assert_distinct_source_and_target(a, c)

    def test_prepare_media_layout_dry_run_hybrid_symlink_copy(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src_base = root / "src_base"
            src_thumbs = root / "src_thumbs"
            for sub in ("library", "upload", "encoded-video", "profile", "backups"):
                (src_base / sub).mkdir(parents=True)
                (src_base / sub / "sample.dat").write_text(sub, encoding="utf-8")
            src_thumbs.mkdir(parents=True)
            (src_thumbs / "thumb.webp").write_text("thumb", encoding="utf-8")

            layout = lm.MountLayout(
                container_media_root="/data",
                host_base_path=str(src_base),
                subdir_host_paths={"thumbs": str(src_thumbs)},
                external_mounts={},
            )

            dry_target = root / "dry_target"
            actions = lm.prepare_media_layout(layout, dry_target, "hybrid", dry_run=True)
            self.assertFalse(dry_target.exists())
            self.assertEqual(len(actions), 6)

            hybrid_target = root / "hybrid_target"
            lm.prepare_media_layout(layout, hybrid_target, "hybrid", dry_run=False)
            self.assertTrue((hybrid_target / "library").is_symlink())
            self.assertTrue((hybrid_target / "upload").is_symlink())
            self.assertFalse((hybrid_target / "thumbs").is_symlink())
            self.assertEqual((hybrid_target / "thumbs" / "thumb.webp").read_text(encoding="utf-8"), "thumb")
            self.assertTrue((hybrid_target / "thumbs" / ".immich").is_file())

            symlink_target = root / "symlink_target"
            lm.prepare_media_layout(layout, symlink_target, "symlink", dry_run=False)
            for sub in lm.MEDIA_SUBDIRS:
                self.assertTrue((symlink_target / sub).is_symlink())

            copy_target = root / "copy_target"
            lm.prepare_media_layout(layout, copy_target, "copy", dry_run=False)
            for sub in lm.MEDIA_SUBDIRS:
                self.assertFalse((copy_target / sub).is_symlink())
                self.assertTrue((copy_target / sub / ".immich").is_file())

    def test_build_remaps_and_update_env_file(self) -> None:
        layout = lm.MountLayout(
            container_media_root="/data",
            host_base_path="/mnt/pool",
            subdir_host_paths={},
            external_mounts={"/external/a": "/nas/a"},
        )
        remaps = lm.build_remaps(["/data"], Path("/host/target"), layout, ["/extra/1=/host/1"])
        self.assertEqual(
            remaps,
            [
                ("/data", "/host/target"),
                ("/external/a", "/nas/a"),
                ("/extra/1", "/host/1"),
            ],
        )

        with tempfile.TemporaryDirectory() as tmp:
            env_file = Path(tmp) / ".env.isolated"
            env_file.write_text("# header\nIMMICH_HOST=127.0.0.1\nIMMICH_MEDIA_LOCATION=/old\n", encoding="utf-8")
            lm.update_env_file(env_file, {"IMMICH_MEDIA_LOCATION": "/new/path", "UPLOAD_LOCATION": "/new/path"})
            content = env_file.read_text(encoding="utf-8")
            self.assertIn("# header", content)
            self.assertIn("IMMICH_HOST=127.0.0.1", content)
            self.assertIn("IMMICH_MEDIA_LOCATION=/new/path", content)
            self.assertIn("UPLOAD_LOCATION=/new/path", content)

    def test_render_cutover_templates_contain_no_secrets(self) -> None:
        compose = lm.render_cutover_compose_override()
        self.assertIn('"127.0.0.1:5432:5432"', compose)
        self.assertIn('"127.0.0.1:6379:6379"', compose)

        pg = lm.PgTarget(container="immich_postgres", database="immich", user="postgres")
        env_tpl = lm.render_cutover_env_template(Path("/srv/lumina-media"), pg, 2283)
        self.assertIn("IMMICH_PORT=2283", env_tpl)
        self.assertIn("IMMICH_MEDIA_LOCATION=/srv/lumina-media", env_tpl)
        self.assertIn("DB_DATABASE_NAME=immich", env_tpl)
        self.assertIn("DB_PASSWORD=<copy-DB_PASSWORD-from-your-existing-immich-.env>", env_tpl)

    def test_subdir_overrides_and_missing_host_mounts(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            existing_thumbs = Path(tmp) / "thumbs"
            existing_thumbs.mkdir()
            existing_lib = Path(tmp) / "library"
            existing_lib.mkdir()
            layout = lm.MountLayout(
                container_media_root="/data",
                host_base_path="/nonexistent/vm-only-mergerfs",
                subdir_host_paths={"thumbs": str(existing_thumbs)},
                external_mounts={},
            )
            missing = dict(lm.find_missing_host_mounts(layout))
            self.assertIn("library", missing)
            self.assertIn("upload", missing)
            self.assertNotIn("thumbs", missing)

            overrides = lm.parse_subdir_maps([f"library={existing_lib}"])
            patched = lm.apply_subdir_overrides(layout, overrides)
            missing_after = dict(lm.find_missing_host_mounts(patched))
            self.assertNotIn("library", missing_after)
            self.assertIn("upload", missing_after)

            with self.assertRaises(ValueError):
                lm.parse_subdir_maps(["invalid_subdir=/tmp"])

    def test_merge_trees_symlink_multi_drive_zero_copy(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            drive_a = root / "drive_a"
            drive_b = root / "drive_b"
            (drive_a / "library" / "u1" / "2022").mkdir(parents=True)
            (drive_a / "library" / "u1" / "2022" / "a.jpg").write_text("from-a-2022", encoding="utf-8")
            (drive_a / "library" / "u1" / "2024").mkdir(parents=True)
            (drive_a / "library" / "u1" / "2024" / "shared_dir_a.jpg").write_text("from-a-2024", encoding="utf-8")
            (drive_a / "library" / "u1" / "2024" / "dup.jpg").write_text("winner-a", encoding="utf-8")

            (drive_b / "library" / "u1" / "2024").mkdir(parents=True)
            (drive_b / "library" / "u1" / "2024" / "shared_dir_b.jpg").write_text("from-b-2024", encoding="utf-8")
            (drive_b / "library" / "u1" / "2024" / "dup.jpg").write_text("loser-b", encoding="utf-8")
            (drive_b / "library" / "u1" / "2025").mkdir(parents=True)
            (drive_b / "library" / "u1" / "2025" / "b.jpg").write_text("from-b-2025", encoding="utf-8")

            dst = root / "merged_library"
            stats = lm.merge_trees_symlink([drive_a / "library", drive_b / "library"], dst, dry_run=False)
            self.assertEqual(stats["dir_links"], 2)
            self.assertEqual(stats["file_links"], 3)
            self.assertEqual(stats["duplicates_skipped"], 1)
            self.assertTrue((dst / "u1" / "2022").is_symlink())
            self.assertTrue((dst / "u1" / "2025").is_symlink())
            self.assertFalse((dst / "u1" / "2024").is_symlink())
            self.assertEqual((dst / "u1" / "2022" / "a.jpg").read_text(encoding="utf-8"), "from-a-2022")
            self.assertEqual((dst / "u1" / "2024" / "shared_dir_a.jpg").read_text(encoding="utf-8"), "from-a-2024")
            self.assertEqual((dst / "u1" / "2024" / "shared_dir_b.jpg").read_text(encoding="utf-8"), "from-b-2024")
            self.assertEqual((dst / "u1" / "2024" / "dup.jpg").read_text(encoding="utf-8"), "winner-a")
            self.assertEqual((dst / "u1" / "2025" / "b.jpg").read_text(encoding="utf-8"), "from-b-2025")

    def test_render_docker_bridge_compose(self) -> None:
        yaml_out = lm.render_docker_bridge_compose(server_service="immich-server", image_tag="lumina-server:local", ml_port=3004)
        self.assertIn("image: lumina-server:local", yaml_out)
        self.assertIn('"host.docker.internal:host-gateway"', yaml_out)
        self.assertIn('IMMICH_MACHINE_LEARNING_URL: "http://host.docker.internal:3004"', yaml_out)
        self.assertIn('IMMICH_CONFIG_MACHINE_LEARNING_URLS: "http://host.docker.internal:3004"', yaml_out)


if __name__ == "__main__":
    unittest.main()
