<p align="center">
  <img src="design/lumina-hero.png" alt="Lumina — Experimental Apple Silicon fork of Immich" width="100%" />
</p>

<p align="center">
  <a href="https://talhamehar007.github.io/immich-experimental/"><img src="https://img.shields.io/badge/showcase-Live_Site-0EA5E9?style=flat-square&labelColor=09090B" alt="Lumina Showcase"></a>
  <a href="https://github.com/Talhamehar007/immich-experimental/releases/latest"><img src="https://img.shields.io/github/v/release/Talhamehar007/immich-experimental?label=release&color=38BDF8&style=flat-square&labelColor=09090B" alt="Latest Release"></a>
  <a href="https://opensource.org/license/agpl-v3"><img src="https://img.shields.io/badge/license-AGPL--3.0-18181B?style=flat-square&labelColor=09090B" alt="License: AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/upstream-Immich_v4.0.0--rc.0-52525B?style=flat-square&labelColor=09090B" alt="Upstream Immich v4.0.0-rc.0">
  <img src="https://img.shields.io/badge/platform-macOS_Apple_Silicon-27272A?style=flat-square&labelColor=09090B" alt="macOS Apple Silicon">
</p>

---

## Overview

**Lumina** (`immich-experimental`) is an independent, native Apple Silicon fork of [Immich](https://github.com/immich-app/immich) engineered for macOS. It preserves full API and wire compatibility with **official Immich iOS/Android `v4.x` mobile apps** and SDK clients while re-engineering 4K video playback, hardware Trickplay scrubbing, native CoreML/Metal/ANE machine learning, parallel multi-frame video AI, Apple Vision OCR, persistent semantic search caching, Theme Studio, and native macOS database operations.

- **Showcase Page:** [talhamehar007.github.io/immich-experimental](https://talhamehar007.github.io/immich-experimental/)
- **Upstream Base:** `immich-app/immich` `main` @ `v4.0.0-rc.0` (`9fb8ce76f`)
- **Mobile Compatibility:** Wire-compatible with official Immich mobile apps (`v4.x`) — mobile clients automatically benefit from multi-frame video CLIP search, multi-frame face clustering, accurate video person avatars, faststart MP4 playback, and PostgreSQL query-embedding caching
- **Runtime Target:** Native macOS Server + Native Apple Silicon ML (Neural Engine, CoreML, Metal GPU, VideoToolbox) backed by PostgreSQL 19 (VectorChord) + dedicated Valkey

> **Disclaimer:** Lumina is not affiliated with, endorsed by, or supported by the Immich team. Do not open issues from this fork on upstream Immich's repository or Discord. Always maintain a [3-2-1 backup](https://www.backblaze.com/blog/the-3-2-1-backup-strategy/) before running experimental builds against personal media.

---

## Apple M4 Measured Benchmarks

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
| **Parallel Multi-Frame Video AI** | Runs CLIP and face detection on frame 0 only; serial frame calls; keyframe-only sampling misses brief faces; >512 MiB CoreML models hang on ANE compile. | **Parallel video frame ML (`6×` throughput)** capped safely for 24 GiB unified RAM (`2` CLIP / `4` Face concurrent, 12-frame CLIP / 30-frame Face), **full-frame face decode for clips `< 60s`** (`videoFullDecodeMaxDuration`), **>512 MiB CoreML Metal GPU routing**, **upright best-frame preference**, **eye-landmark auto-straightening**, and `GET /api/faces/:id/frame` previews. |
| **Search History & CLIP Cache** | In-memory 5-term history lost on reload; RAM-only text cache triggers `8–10 s` cold CLIP reloads. | **Persistent per-user search history** (`10,000` stored, instant prefix/substring filter) + **Permanent PostgreSQL CLIP text-vector cache** (`~2 ms` repeat queries across restarts). |
| **Theme Studio & UI Polish** | Single dark/light theme with raw CSS textarea. | **6 built-in themes (including Lumina Studio full-UI redesign) + interactive Theme Studio** (live CSS/JSON import/export, strict CSP compliance, per-user toggle), centered blinking timeline jumps, and fixed zoom info-panel layout. |
| **Native macOS Backups & Ops** | Hardcoded Debian `pg_dump` fails on macOS; `unionfs-fuse` RO branches inflate reported disk usage; concurrent `SidecarWrite` jobs can collide and wipe API tags. | **Cross-platform `pg_dump`/`psql` resolution**, **Lumina-branded backups**, **accurate multi-volume decimal `GB`/`TB` storage stats** (`IMMICH_STORAGE_PATHS` + click-to-expand sidebar breakdown), **race-safe serialized `SidecarWrite`** preserving `lockedProperties`, and upstream version-check disabled by default. |
| **Large Uploads, Isolation & Migration** | Eager directory scans, Chromium WASM OOM, shared `immich_*` cookies collide on `localhost`. | **Lazy streaming uploads** + pooled SHA-1 Workers, **1s live queue polling**, **namespaced `lumina_*` cookies** (with non-localhost fallback), **isolated dev stack** (`4283`/`4004`/`5443`/`6390`), and a **reversible Immich→Lumina migration CLI**. |

---

## Technical Deep Dive

### 1. Video Playback, Rust Faststart & Hardware Trickplay
- **Rust Virtual Faststart (`@immich/native-core`):** Parses MP4/MOV box trees in Rust (`~1 ms` on 250 MB 4K clips) and remaps HTTP Range slices in memory (`server/src/utils/faststart.ts`) without touching originals on disk.
- **Dedicated Trickplay Pipeline (`QueueName.VideoTrickplay`):** Auto-runs on new uploads and exposes bulk **Missing / All / Pause / Clear** controls in `/admin/queues`. Uses two-stage zero-decode bitstream keyframe-drop (`-c:v copy -bsf:v noise=drop=not(key)` → VideoToolbox HW decode) for 4K and `> 2m` videos, midpoint software sampling for short clips, and scaled timeouts + full-range YUV handling for long/10-bit videos.

### 2. Apple Silicon CoreML, Vision ANE OCR & Parallel Video AI
- **Native Swift Apple Vision OCR (`libvision_ocr.dylib`):** Loaded in-process via GIL-releasing `ctypes` with automatic `.accurate` → `.fast` fallback and a 3-card Admin engine selector alongside PaddleOCR ONNX.
- **Parallel Multi-Frame Video ML:** Runs concurrent frame inference (`2` concurrent CLIP across 12 sampled frames, `4` concurrent Face across 30 sampled frames) with automatic `CPUAndGPU` CoreML routing for >512 MiB models to prevent ANE compilation hangs on unified memory Macs.
- **Upright & Auto-Straightened Faces:** Emits SCRFD eye-landmark `rollAngle`, prefers upright representative frames per face cluster, persists metadata in `lumina_face_metadata`, straightens tilted avatars via zero-black-corner FFmpeg `crop → rotate → crop`, and serves exact video frames via `GET /api/faces/:id/frame`.

### 3. Persistent Search History & PostgreSQL Text-Vector Cache
- **L1 + L2 CLIP Text-Vector Cache (`lumina_search_embedding_cache`):** Checks a 1,000-entry RAM `LRUMap`, then an indexed PostgreSQL table (`UPDATE ... RETURNING embedding` atomic hit bump), skipping `8–10 s` cold text-encoder reloads on repeat queries.
- **Per-User History (`lumina_search_history`):** Hydrates instantly from `localStorage`, syncs with PostgreSQL (`GET/POST/DELETE /api/search/history`), and preserves cached embeddings when a user clears personal search history.

### 4. Theme Studio & Native macOS Operations
- **Theme Studio:** Ships 6 curated built-in themes — including **Lumina Studio** (rounded gallery tiles, floating pill sidebar, frosted glass chrome, and focus-blurred search) — plus live custom CSS/JSON import & export under strict CSP, configurable globally or per-user.
- **Native Database Backups:** Resolves `pg_dump`/`pg_dumpall`/`psql` via `IMMICH_POSTGRES_BIN_DIR`, Debian paths, and Homebrew `postgresql@<ver>` / `libpq`, writes `lumina-db-backup-<timestamp>-<lumina-version>-pg<pg-version>.sql.gz`, and maintains backwards-compatible retention and restore for legacy `immich-db-backup-*` archives.

### 5. First-Class Configurability (Admin GUI, JSON & Env Vars)
Every Lumina subsystem is configurable through **Admin Settings**, Admin JSON import/export, and `IMMICH_CONFIG_*` environment variables (with automatic UI lock hints):

| Subsystem | Environment Variables | Defaults |
| :--- | :--- | :--- |
| **Search Cache & History** | `IMMICH_CONFIG_MACHINE_LEARNING_SEARCH_CACHE_{ENABLED,MAX_ENTRIES,HISTORY_ENABLED,RECENT_LIMIT,HISTORY_MAX_ENTRIES}` | `true`, `10000` (`0`=forever), `true`, `5`, `10000` |
| **Upright & Straightened Faces** | `IMMICH_CONFIG_MACHINE_LEARNING_FACIAL_RECOGNITION_{PREFER_UPRIGHT_FACES,AUTO_STRAIGHTEN_THUMBNAILS,STRAIGHTEN_MIN_ANGLE,VIDEO_FULL_DECODE_MAX_DURATION}` | `true`, `true`, `10` (`0–45°`), `60`s |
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

- **Interactive Showcase:** [talhamehar007.github.io/immich-experimental](https://talhamehar007.github.io/immich-experimental/)
- **Migrating from Official Immich:** [`docs/migration-from-immich.md`](docs/migration-from-immich.md)
- **Isolated Side-by-Side Setup:** [`docs/isolated-environment.md`](docs/isolated-environment.md)
- **Apple Silicon Native Notes:** [`docs/apple-silicon-native.md`](docs/apple-silicon-native.md)
- **Upstream Project:** Built on [Immich](https://immich.app) ([`immich-app/immich`](https://github.com/immich-app/immich)) under the **GNU AGPL-3.0** license.
