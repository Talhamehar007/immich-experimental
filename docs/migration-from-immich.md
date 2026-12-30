# Migrating from Official Immich to Lumina

Lumina preserves **100% upstream PostgreSQL schema compatibility** with official Immich (`v4.x` / `main`) and adds only three self-bootstrapping tables (`lumina_search_embedding_cache`, `lumina_search_history`, `lumina_face_metadata`). Because upstream schema drift checks ignore extra tables, you can migrate an entire Immich library — or roll back to official Immich — without re-uploading media or losing metadata.

## What Is Preserved (100%)

- **Users, credentials, API keys, and sessions** (`"user"`, OAuth/password hashes)
- **All photos, videos, Live Photos, RAWs, and sidecars** (`asset`, `asset_file`, `asset_exif`)
- **Albums, shared links, partner sharing, stacks, and favorites** (`album`, `shared_link`, `stack`)
- **Named people and every detected face** (`person`, `asset_face`, face embeddings)
- **GPS coordinates, reverse-geocoded cities/countries, and map history** (`asset_exif`)
- **Tags, Memories, and CLIP Smart Search vectors** (`tag`, `memory`, `smart_search`)
- **External libraries** (`library."importPaths"` automatically remapped when Docker external mounts are detected or passed via `--remap`)

---

## Safety Guarantees

1. **Dry-run by default:** `clone`, `from-backup`, `cutover`, and `rollback` never modify databases or files unless `--execute` is passed.
2. **Production guard:** `clone` refuses to run if source and target PostgreSQL instances resolve to the same container/database.
3. **Host-mount pre-flight check:** If Docker mounts a Linux-VM-only filesystem (such as Colima `mergerfs` or a Docker named volume) that is not directly visible on macOS, `inspect` flags it and `clone`/`cutover --execute` refuses to create empty directories unless you pass host-visible paths via `--source-media` or `--subdir-map`.
4. **Automatic rollback snapshots:** Every execution writes a timestamped folder under `.immich-migrations/<migration-id>/` containing a compressed `pg_dump` snapshot, `forward-path-rewrite.sql`, `reverse-path-rewrite.sql`, `.env.isolated.bak` (for clones), and `manifest.json`.

---

## Step 1: Read-Only Pre-Flight Audit (`inspect`)

Start with a 100% read-only audit of your running official Immich instance:

```bash
lumina migrate inspect
# or: pnpm migrate inspect | ./scripts/apple-silicon/immich-macos.sh migrate inspect
```

This reports:
- Official Immich server version, PostgreSQL version/size, and VectorChord / extension status
- Exact counts of users, photos, videos, albums, named people, faces, GPS assets, tags, memories, CLIP embeddings, and external libraries
- Docker mount layout (single mount, split mounts for `thumbs`/`encoded-video`/`profile`/`backups`, external library binds, and VM-only mount warnings)
- Whether `immich_postgres` and `immich_redis` expose host ports or are Docker-network-only
- Free disk space on the Lumina target volume

Use `--json` for machine-readable output, or override defaults with `--source-container`, `--source-pg-container`, `--source-db-url`, `--source-url`, and `--source-media`.

---

## Choose Your Migration Path

| Path | Touches Prod Immich? | Disk Overhead | Best For |
| :--- | :--- | :--- | :--- |
| **1. `clone`** (Side-by-side) | **No** (read-only `pg_dump`) | `symlink`: ~0 B, `hybrid`: thumbs/encoded only, `copy`: full copy | Testing your entire real library on Lumina (`:3283`) while official Immich (`:2283`) keeps running |
| **2. `from-backup`** | **No** | Depends on `--media-mode` | Migrating from an official Immich `.sql` / `.sql.gz` backup or moving from another machine/NAS |
| **3. `cutover`** (In-place) | **Yes** (reversible via `rollback`) | **Zero-copy** (symlinks + atomic path rewrite) | Replacing official Immich on `:2283` using the existing PostgreSQL database and media drives |
| **4. `docker-bridge`** (Compose override) | **No** (writes override file only) | **Zero-copy, zero DB rewrites** | Keeping Linux-VM-only `mergerfs` mounts in Docker while running Lumina Server + Native Apple Silicon ML (`:3004`) |

---

## Path 1: Safe Side-by-Side Clone (`clone`)

Clones your official Immich database into Lumina's isolated PostgreSQL (`immich_exp_postgres` on `:5433`) and prepares a unified host media root for Lumina (`:3283`) without modifying your production database or original media files.

```bash
# Preview plan (dry-run, zero changes)
lumina migrate clone --media-mode hybrid --target-media /path/to/lumina-data

# Execute clone
lumina migrate clone --media-mode hybrid --target-media /path/to/lumina-data --execute
```

### Media Modes
- `--media-mode hybrid` *(default)*: Symlinks `library/` and `upload/` (zero-copy, read originals in place) and copies mutable derivative directories (`thumbs/`, `encoded-video/`, `profile/`, `backups/` — using instant APFS copy-on-write when on the same volume) so Lumina's Trickplay sprites and straightened face avatars never mix into production directories.
- `--media-mode symlink`: Zero-copy symlinks for all six directories (ideal when free disk space is tight).
- `--media-mode copy`: Full independent copy of every directory.

### Split Mounts, External Libraries, and Custom Paths
- Override individual subdirectories on the host with repeatable `--subdir-map`:
  ```bash
  lumina migrate clone \
    --media-mode symlink \
    --subdir-map library=/path/to/originals/library \
    --subdir-map upload=/path/to/originals/upload \
    --subdir-map thumbs=/path/to/nvme/thumbs \
    --target-media /path/to/lumina-data \
    --execute
  ```
- Remap external library paths stored inside Docker with repeatable `--remap`:
  ```bash
  lumina migrate clone --remap /external/family=/path/to/nas/family --execute
  ```

---

## Path 2: Import an Official Immich Backup (`from-backup`)

Works with any official Immich `.sql` or `.sql.gz` database dump (including older `pgvecto.rs` or PostgreSQL 14–19 dumps). Automatically normalizes `search_path`, strips PG 17–19 `\restrict`/`\unrestrict` directives, initializes VectorChord extensions, and rewrites container path prefixes (`/data`, `/usr/src/app/upload`) to your host media path.

```bash
# Dry-run preview
lumina migrate from-backup /path/to/immich-db-backup.sql.gz \
  --source-media /path/to/immich-library \
  --target-media /path/to/lumina-data \
  --media-mode symlink

# Execute import
lumina migrate from-backup /path/to/immich-db-backup.sql.gz \
  --source-media /path/to/immich-library \
  --target-media /path/to/lumina-data \
  --media-mode symlink \
  --execute
```

---

## Path 3: In-Place Replacement (`cutover`)

Replaces official `immich_server` with Lumina while keeping the **exact same PostgreSQL database and media drives** (zero media duplication):

1. Takes a full `pre-cutover-backup.sql.gz` snapshot first.
2. Optionally stops stock `immich_server` (`--stop-source`).
3. Creates a unified zero-copy symlink root (`--target-media`) combining any split mounts (`library`, `upload`, `thumbs`, `encoded-video`, `profile`, `backups`).
4. Atomically rewrites all 10 Immich DB path columns in a single transaction (`BEGIN ... COMMIT`) and saves `reverse-path-rewrite.sql`.
5. If your existing `immich_postgres` / `immich_redis` containers do not expose loopback host ports, emits `.immich-migrations/<id>/docker-compose.lumina-ports.yml` (binding only `127.0.0.1:5432` and `127.0.0.1:6379`) plus `.immich-migrations/<id>/env.production.template`.

```bash
# Preview cutover plan (dry-run, zero changes)
lumina migrate cutover --port 2283 --target-media /path/to/lumina-production-media

# Execute cutover when ready
lumina migrate cutover --port 2283 --target-media /path/to/lumina-production-media --stop-source --execute
```

### Special Case: Linux VM-Only Mounts (e.g. Colima `mergerfs` Multi-Drive Pools)

Native macOS processes can only read files mounted on the macOS host filesystem. If your official Immich Docker stack pools multiple drives inside a Linux VM (e.g. `fuse.mergerfs` at `/mnt/immich-pool` inside Colima), you have three built-in choices:

1. **Zero-copy multi-drive symlink union (`--merge-source`, native macOS speed):** Pass each physical host drive directly to `clone` or `from-backup` — Lumina merges overlapping directories and symlinks every non-overlapping subtree in O(1) with zero bytes copied:
   ```bash
   lumina migrate clone \
     --media-mode symlink \
     --merge-source /Volumes/DriveA/immich \
     --merge-source /Volumes/DriveB/immich \
     --target-media /path/to/lumina-data \
     --execute
   ```
2. **Zero-rewrite Docker Bridge + Native Apple Silicon ML (`docker-bridge`):** Keep your existing Docker `/data` (`mergerfs`), Postgres, and Redis 100% unchanged and swap only the server image while routing ML to Native Apple Silicon CoreML + Apple Vision ANE (`:3004`):
   ```bash
   # Preview generated Compose override (dry-run)
   lumina migrate docker-bridge

   # Write override file into .immich-migrations/<id>/ (never modifies running containers)
   lumina migrate docker-bridge --execute
   ```
3. **Expose the VM pool or consolidate onto one host-mounted drive:** Mount the VM pool onto macOS (loopback NFS/SMB) or consolidate onto a single SSD/RAID and pass `--source-media /Volumes/<drive>/immich` to `clone` or `cutover`.

---

## Verification & Rollback

### Standalone Verification (`verify`)

Verifies row counts across all 14 core tables and checks on-disk readability for sampled original assets, derived asset files, and person thumbnails:

```bash
lumina migrate verify
lumina migrate verify --sample-size 100 --json
```

### Reversing a Migration (`rollback`)

Every `clone`, `from-backup`, and `cutover` prints its `<migration-id>` (stored under `.immich-migrations/`):

```bash
# Preview rollback (dry-run)
lumina migrate rollback <migration-id>

# Execute rollback
lumina migrate rollback <migration-id> --execute

# For in-place cutover: optionally restore full pre-cutover dump or remove lumina_* tables
lumina migrate rollback <migration-id> --drop-lumina-tables --execute
lumina migrate rollback <migration-id> --full-db-restore --execute
```

---

## Optional Post-Migration Lumina Upgrades

All existing thumbnails, faces, GPS locations, albums, and CLIP vectors work immediately on first login. When ready, you can optionally trigger Lumina-exclusive enrichments in **Admin → Jobs**:

- **Video Trickplay → Missing:** Generates tiled hover-scrubbing sprites for existing videos without re-encoding originals.
- **OCR → Missing:** Runs native Apple Vision ANE OCR on existing photos for Live Text selection and text search.
- **Face Detection / Smart Search (videos):** Optionally re-run on videos to benefit from Lumina's 30-frame temporal sampling and upright eye-landmark face straightening.
