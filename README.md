<p align="center">
  <img src="design/lumina-hero.png" alt="Lumina — Native Apple Silicon Fork of Immich" width="100%" />
</p>

<p align="center">
  <a href="https://talhamehar007.github.io/immich-experimental/"><img src="https://img.shields.io/badge/website-Live_Showcase-0EA5E9?style=flat-square&labelColor=09090B" alt="Lumina Website"></a>
  <a href="https://github.com/Talhamehar007/immich-experimental/releases/latest"><img src="https://img.shields.io/github/v/release/Talhamehar007/immich-experimental?label=release&color=38BDF8&style=flat-square&labelColor=09090B" alt="Latest Release"></a>
  <a href="https://opensource.org/license/agpl-v3"><img src="https://img.shields.io/badge/license-AGPL--3.0-18181B?style=flat-square&labelColor=09090B" alt="License: AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/upstream-Immich_v4.0.0--rc.0-52525B?style=flat-square&labelColor=09090B" alt="Upstream Immich v4.0.0-rc.0">
  <img src="https://img.shields.io/badge/platform-macOS_Apple_Silicon-27272A?style=flat-square&labelColor=09090B" alt="macOS Apple Silicon">
</p>

<p align="center">
  <a href="#product-tour">Product Tour</a> &middot;
  <a href="#apple-m4-measured-benchmarks">Benchmarks</a> &middot;
  <a href="#complete-feature-catalog">Features</a> &middot;
  <a href="#what-lumina-improves-over-upstream-immich">Upstream Diff</a> &middot;
  <a href="#configuration-reference">Configuration</a> &middot;
  <a href="#quick-start-macos-apple-silicon">Quick Start</a>
</p>

---

## Overview

**Lumina** (`immich-experimental`) is an independent, native Apple Silicon fork of [Immich](https://github.com/immich-app/immich) engineered from the ground up for macOS hardware. It maintains **100% API and wire compatibility with official Immich iOS & Android `v4.x` mobile apps** while replacing CPU-bound bottlenecks with native Apple Silicon acceleration:

- **Instant 4K Direct Play** via zero-copy Rust virtual MP4 faststart (`~1 ms` on 250 MB 4K clips) and closed-GOP VideoToolbox HLS
- **33× Faster Video Trickplay Scrubbing** via zero-decode bitstream keyframe-drop (`-bsf:v noise`) + Apple VideoToolbox
- **15× Faster Apple Vision ANE OCR** (`~20 ms/photo`) with native Apple Live Text selection overlay
- **6× Faster Parallel Multi-Frame Video AI** (12-frame CLIP, 30-frame cosine-clustered Faces, `< 60s` full-frame face decode, SCRFD upright avatar straightening, and Metal GPU CoreML routing)
- **~2 ms Semantic Search** backed by a permanent PostgreSQL L2 CLIP text-vector cache and 10,000-entry searchable per-user history
- **Lumina Studio & 6-Theme Studio**, accurate multi-volume decimal `GB`/`TB` storage reporting (`IMMICH_STORAGE_PATHS`), race-safe per-asset serialized `SidecarWrite`, and native macOS database backups

> **Live Product Website:** [talhamehar007.github.io/immich-experimental](https://talhamehar007.github.io/immich-experimental/)
>
> **Disclaimer:** Lumina is an independent fork and is not affiliated with, endorsed by, or supported by the Immich team. Do not report Lumina issues on upstream Immich's repository or Discord. Always maintain a [3-2-1 backup](https://www.backblaze.com/blog/the-3-2-1-backup-strategy/) before running experimental builds against personal media.

---

## Product Tour

### 1. Lumina Studio UI, Uniform Album Grid & ~2 ms Semantic Search
Frosted glass navigation, floating pill sidebar with click-to-expand multi-volume `Storage space` (`GB`/`TB`), uniform spaced album cards (`gap-4`, stretched row heights), centered signal-yellow timeline target jumps, and persistent PostgreSQL L2 CLIP search history.

<p align="center">
  <img src="docs/images/showcase-studio-gallery.png" alt="Lumina Studio UI, Uniform Album Grid, Semantic Search & Multi-Volume Sidebar" width="100%" />
</p>

### 2. 4K Direct Play, Hardware Trickplay & Stats for Nerds
Defaults to Original (Source) playback with `~1 ms` Rust virtual MP4 faststart, automatic 1-shot HLS fallback, HiDPI Jellyfin-style Trickplay hover sprites generated 33× faster via BSF keyframe-drop + VideoToolbox, quick speed chips (`0.5×`–`2×`), dynamic `8K`/`4K`/`2K`/`HD` badges, and a live **Stats for Nerds** HUD.

<p align="center">
  <img src="docs/images/showcase-video-trickplay.png" alt="Lumina 4K Direct Play Video Player, Hardware Trickplay Hover & Stats for Nerds" width="100%" />
</p>

### 3. Apple Vision ANE Live Text & Parallel Multi-Frame Video AI
Compiled Swift `libvision_ocr.dylib` runs on the Apple Neural Engine with translucent selectable Live Text boxes and a floating **Copy all** pill. Video indexing samples 12 CLIP frames and 30 Face frames in parallel with `< 60s` full-frame face decode, SCRFD eye-landmark upright avatar straightening, and Metal `CPUAndGPU` routing for `> 512 MiB` CoreML models.

<p align="center">
  <img src="docs/images/showcase-ai-ocr-faces.png" alt="Apple Vision ANE Live Text OCR & Parallel Multi-Frame Video AI" width="100%" />
</p>

### 4. Admin Operations, Multi-Volume Decimal Storage & 6-Theme Studio
Real-time 1s BullMQ queue monitoring, accurate decimal `GB`/`TB` combined and per-drive disk stats across pooled volumes (`IMMICH_STORAGE_PATHS`), race-safe per-asset serialized `SidecarWrite`, native Homebrew `pg_dump` Lumina backups, and CSP-safe 6-theme Theme Studio.

<p align="center">
  <img src="docs/images/showcase-admin-ops.png" alt="Lumina Admin Server Status, Multi-Volume Decimal Storage, Live Queues & Theme Studio" width="100%" />
</p>

---

## Apple M4 Measured Benchmarks

Benchmarked on Apple M4 (10-core CPU, 10-core GPU, 16-core ANE, 24 GiB unified memory) running the native macOS stack.

<p align="center">
  <img src="design/lumina-benchmarks.png" alt="Lumina Apple M4 Measured Benchmarks" width="100%" />
</p>

---

## What Lumina Improves Over Upstream Immich

| Area | Upstream Immich | Lumina |
| :--- | :--- | :--- |
| **4K MP4 Direct Play** | Trailing-`moov` MP4/MOV clips (DJI, iPhone, cinema cameras) stall on multiple range seeks or trigger pre-transcoding. | **Zero-copy Rust virtual MP4 faststart** (`~1 ms` atom plan on 250 MB 4K clips, LRU-cached HTTP Range remapping, zero disk copies). |
| **Adaptive HLS Transcoding** | VideoToolbox transcodes round-trip through CPU RAM, emit B-frames, flash black on Chromium segment boundaries, and drop quality on TTFB jitter. | **Zero-copy `scale_vt` + closed-GOP VideoToolbox** (`-prio_speed 1 -bf 0`), universal Metal HDR→SDR tone-mapping, TTFB-immune ABR, and race-free segment handoff. |
| **Video Trickplay Scrubbing** | Timestamp-only hover tooltip on the seek bar. | **Jellyfin-style tiled Trickplay sprites** on dedicated `VideoTrickplay` queue, **zero-decode BSF keyframe-drop + VideoToolbox** (`33×` faster on 4K60), full-range YUV MJPEG & long-video timeout hardening, and HiDPI hover cards. |
| **Video Player UI** | Defaults to transcoded stream; static `HD` badge. | **Defaults to Original (Source)** with automatic 1-shot HLS fallback, dynamic **`8K`/`4K`/`2K`/`HD` badge**, quick speed chips (`0.5×`–`2×`), fine `0.25×`–`3×` slider, PiP, touch/keyboard gestures, and **Stats for Nerds**. |
| **Apple Vision ANE OCR & Live Text** | CPU ONNX PaddleOCR with opaque blue boxes and ghosted hover labels. | **Compiled Swift Apple Vision ANE OCR** (`apple-vision` default on Apple Silicon, `apple-vision-fast` `~20 ms/photo`, 3-card Admin selector) + **Apple Live Text overlay** (translucent highlight, native `::selection`, floating **Copy all** pill). |
| **Parallel Multi-Frame Video AI** | Runs CLIP and face detection on frame 0 only; serial frame calls; keyframe-only sampling misses brief faces; `> 512 MiB` CoreML models hang on ANE compile. | **Parallel video frame ML (`6×` throughput)** capped safely for 24 GiB unified RAM (`2` CLIP / `4` Face concurrent, 12-frame CLIP / 30-frame Face), **full-frame face decode for clips `< 60s`** (`videoFullDecodeMaxDuration`), **`> 512 MiB` CoreML Metal GPU routing**, **upright best-frame preference**, **eye-landmark auto-straightening**, and `GET /api/faces/:id/frame` previews. |
| **Search History & CLIP Cache** | In-memory 5-term history lost on reload; RAM-only text cache triggers `8–10 s` cold CLIP reloads. | **Persistent per-user search history** (`10,000` stored, instant prefix/substring filter) + **Permanent PostgreSQL CLIP text-vector cache** (`~2 ms` repeat queries across restarts). |
| **Theme Studio & Gallery Polish** | Single dark/light theme with raw CSS textarea; album cards lack horizontal gap or uniform row height when styled. | **6 built-in themes (including Lumina Studio full-UI redesign) + interactive Theme Studio** (live CSS/JSON import/export, strict CSP compliance, per-user toggle), **uniform spaced album grid (`gap-4`, `h-full`)**, centered blinking timeline jumps, and fixed zoom info-panel layout. |
| **Storage Stats & Sidecar Reliability** | `unionfs-fuse` RO branches inflate reported used space; binary `GiB`/`TiB` units; concurrent `SidecarWrite` jobs collide and wipe API tags. | **Multi-volume decimal `GB`/`TB` storage stats** (`IMMICH_STORAGE_PATHS` with `stat.dev` dedup, Admin volume table, click-to-expand sidebar breakdown) + **race-safe per-asset serialized `SidecarWrite`** preserving `lockedProperties` on errors/moves/edits. |
| **Native macOS Backups & Ops** | Hardcoded Debian `/usr/lib/postgresql/<ver>/bin/pg_dump` fails natively on macOS; shared `immich_*` cookies collide on `localhost`. | **Cross-platform `pg_dump`/`psql` resolution**, **Lumina-branded backups** (`lumina-db-backup-*`) with legacy restore compatibility, **namespaced `lumina_*` cookies**, **1s live queue polling**, **isolated dev stack** (`4283`/`4004`/`5443`/`6390`), and a **reversible Immich→Lumina migration CLI**. |

---

## Complete Feature Catalog

### 1. Video Playback, Rust Faststart & Hardware Trickplay
- **Rust Virtual Faststart (`@immich/native-core`):** Parses MP4/MOV box trees in Rust (`~1 ms` on 250 MB 4K clips) and remaps HTTP Range slices in memory (`server/src/utils/faststart.ts`) without touching originals on disk.
- **Dedicated Trickplay Pipeline (`QueueName.VideoTrickplay`):** Auto-runs on new uploads and exposes bulk **Missing / All / Pause / Clear** controls in `/admin/queues`. Uses two-stage zero-decode bitstream keyframe-drop (`-c:v copy -bsf:v noise=drop=not(key)` → VideoToolbox HW decode) for 4K and `> 2m` videos, midpoint software sampling for short clips, and scaled timeouts + full-range YUV handling for long/10-bit videos.

### 2. Apple Silicon CoreML, Vision ANE OCR & Parallel Video AI
- **Native Swift Apple Vision OCR (`libvision_ocr.dylib`):** Loaded in-process via GIL-releasing `ctypes` with automatic `.accurate` → `.fast` fallback and a 3-card Admin engine selector alongside PaddleOCR ONNX.
- **Parallel Multi-Frame Video ML:** Runs concurrent frame inference (`2` concurrent CLIP across 12 adaptive/perceptually deduplicated frames, `4` concurrent Face across 30 sampled frames), full-frame VideoToolbox decode for clips shorter than `60s` (`videoFullDecodeMaxDuration`), and automatic `CPUAndGPU` CoreML routing for `> 512 MiB` models.
- **Upright & Auto-Straightened Faces:** Emits SCRFD eye-landmark `rollAngle`, prefers upright representative frames per face cluster, persists metadata in `lumina_face_metadata`, straightens tilted avatars via zero-black-corner FFmpeg `crop → rotate → crop`, and serves exact video frames via `GET /api/faces/:id/frame`.

### 3. Persistent Search History & PostgreSQL Text-Vector Cache
- **L1 + L2 CLIP Text-Vector Cache (`lumina_search_embedding_cache`):** Checks a 1,000-entry RAM `LRUMap`, then an indexed PostgreSQL table (`UPDATE ... RETURNING embedding` atomic hit bump), skipping `8–10 s` cold text-encoder reloads on repeat queries.
- **Per-User History (`lumina_search_history`):** Hydrates instantly from `localStorage`, syncs with PostgreSQL (`GET/POST/DELETE /api/search/history`), and preserves cached embeddings when a user clears personal search history.

### 4. Theme Studio, Multi-Volume Storage & Sidecar Integrity
- **Theme Studio & Gallery Polish:** Ships 6 curated built-in themes — including **Lumina Studio** (rounded gallery tiles, floating pill sidebar, frosted glass chrome, focus-blurred search, and uniform spaced album cards) — plus live custom CSS/JSON import & export under strict CSP, configurable globally or per-user.
- **Accurate Multi-Volume Decimal Storage (`IMMICH_STORAGE_PATHS`):** Sums true `statfs` usage across physical volumes with `stat.dev` deduplication, exposes optional `volumes[]` on `GET /api/server/storage`, renders decimal `GB`/`TB` readouts matching `df -H`, and provides both an Admin Server Status volume table and a click-to-expand sidebar breakdown.
- **Race-Safe `SidecarWrite`:** Rethrows ExifTool write errors in `MetadataRepository.writeTags()`, serializes `SidecarWrite` per `assetId` via an in-process FIFO lock, cleans up stale `.xmp` files and re-queues on mid-write moves/deletes, and diffs pre/post-write snapshots per locked property so rapid API tag/description updates never wipe asset metadata.
- **Native Database Backups:** Resolves `pg_dump`/`pg_dumpall`/`psql` via `IMMICH_POSTGRES_BIN_DIR`, Debian paths, and Homebrew `postgresql@<ver>` / `libpq`, writing `lumina-db-backup-<timestamp>-<lumina-version>-pg<pg-version>.sql.gz` with backwards-compatible retention and restore for legacy `immich-db-backup-*` archives.

---

## Configuration Reference

Every Lumina subsystem is configurable through **Admin Settings**, Admin JSON import/export, and environment variables (with automatic UI lock hints):

| Subsystem | Environment Variables | Defaults |
| :--- | :--- | :--- |
| **Search Cache & History** | `IMMICH_CONFIG_MACHINE_LEARNING_SEARCH_CACHE_{ENABLED,MAX_ENTRIES,HISTORY_ENABLED,RECENT_LIMIT,HISTORY_MAX_ENTRIES}` | `true`, `10000` (`0`=forever), `true`, `5`, `10000` |
| **Video Face & Upright Avatars** | `IMMICH_CONFIG_MACHINE_LEARNING_FACIAL_RECOGNITION_{PREFER_UPRIGHT_FACES,AUTO_STRAIGHTEN_THUMBNAILS,STRAIGHTEN_MIN_ANGLE,VIDEO_FULL_DECODE_MAX_DURATION}` | `true`, `true`, `10` (`0–45°`), `60`s |
| **Multi-Volume Storage Stats** | `IMMICH_STORAGE_PATHS` | Comma-separated absolute paths (`[Label=]/path`) for accurate decimal `GB`/`TB` pool & per-drive stats |
| **Video Trickplay** | `IMMICH_CONFIG_TRICKPLAY_{ENABLED,TILE_SIZE,QUALITY,INTERVAL_SCALE,MAX_TILES,HARDWARE_ACCELERATION,GENERATE_ON_DEMAND}` | `true`, `320`, `85`, `1`, `1200`, `true`, `true` |
| **Trickplay Concurrency** | `IMMICH_CONFIG_JOB_VIDEO_TRICKPLAY_CONCURRENCY` | `4` |
| **Theme Studio** | `IMMICH_CONFIG_THEME_{PRESET,ALLOW_USER_THEMES,MAX_CUSTOM_THEMES_PER_USER,MAX_CUSTOM_CSS_BYTES}` | `default`, `true`, `20`, `102400` |
| **Native macOS Postgres Tools** | `IMMICH_POSTGRES_BIN_DIR` | Auto-detects Homebrew / Debian paths |

---

## Architecture

```mermaid
flowchart LR
  Clients["Web SPA / Official Immich Mobile v4"] -->|"HTTP / Range / HLS / Trickplay"| Server["Native NestJS Server (macOS)"]
  Server --> Rust["@immich/native-core (Rust Virtual Faststart)"]
  Server --> FFmpeg["FFmpeg VideoToolbox + BSF Trickplay"]
  Server -->|"CoreML / Vision ANE OCR / SCRFD"| ML["Native Python ML (CoreML + Metal + ANE)"]
  Server --> PG["PostgreSQL 19 + VectorChord"]
  Server --> Redis["Dedicated Valkey (AOF Persistence)"]
```

Isolated dev stack binds strictly to `127.0.0.1` on disjoint ports (`4283` server / `4004` ML / `5443` Postgres / `6390` Valkey) with `restart: no`, leaving any production instance untouched.

---

## Quick Start (macOS Apple Silicon)

### Prerequisites
- **macOS on Apple Silicon** with `brew install ffmpeg vips webp libpq`
- **`uv`** for the native Python CoreML + Apple Vision ML environment (`machine-learning/`)
- **Node.js + `pnpm`** and **Rust toolchain** (when rebuilding `@immich/native-core` with `LIBRARY_PATH=/opt/homebrew/opt/vips/lib`)
- **Docker** (Colima / OrbStack / Docker Desktop for Postgres 19 VectorChord + Valkey containers)

### Commands

```bash
# Verify CoreML, VideoToolbox, libpq, and port availability
./scripts/apple-silicon/immich-macos.sh doctor

# Start / stop / restart the full isolated dev stack (Server 4283, ML 4004, PG 5443, Valkey 6390)
pnpm start          # or: ./scripts/apple-silicon/immich-macos.sh start
pnpm stop           # or: ./scripts/apple-silicon/immich-macos.sh stop
pnpm restart        # or: ./scripts/apple-silicon/immich-macos.sh restart

# Start / stop / restart only the native server (keeps ML models warm)
pnpm server:start
pnpm server:stop
pnpm server:restart

# Check live service health and stream logs
pnpm status
pnpm logs

# Migrate from an official Immich server (read-only inspect, side-by-side clone, backup import, cutover)
pnpm migrate inspect
pnpm migrate clone --media-mode hybrid   # dry-run; add --execute to run
```

Open **`http://127.0.0.1:4283/`** (isolated dev) or your production port.

---

## Documentation & License

- **Live Showcase Website:** [talhamehar007.github.io/immich-experimental](https://talhamehar007.github.io/immich-experimental/)
- **Migrating from Official Immich:** [`docs/migration-from-immich.md`](docs/migration-from-immich.md)
- **Isolated Side-by-Side Setup:** [`docs/isolated-environment.md`](docs/isolated-environment.md)
- **Apple Silicon Native Notes:** [`docs/apple-silicon-native.md`](docs/apple-silicon-native.md)
- **Upstream Project:** Built on [Immich](https://immich.app) ([`immich-app/immich`](https://github.com/immich-app/immich)) under the **GNU AGPL-3.0** license.
