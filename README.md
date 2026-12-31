<p align="center">
  <img src="design/lumina-hero.png" alt="Lumina v0.8.0 — Experimental Apple Silicon fork of Immich" width="100%" />
</p>

<p align="center">
  <a href="https://opensource.org/license/agpl-v3"><img src="https://img.shields.io/badge/license-AGPL--3.0-18181B?style=flat-square&labelColor=09090B" alt="License: AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/lumina-v0.8.0-0EA5E9?style=flat-square&labelColor=09090B" alt="Lumina v0.8.0">
  <img src="https://img.shields.io/badge/upstream-Immich_v4.0.0--rc.0-52525B?style=flat-square&labelColor=09090B" alt="Immich v4.0.0-rc.0">
  <img src="https://img.shields.io/badge/platform-macOS_Apple_Silicon-27272A?style=flat-square&labelColor=09090B" alt="Apple Silicon">
</p>

---

## Overview

**Lumina** (`immich-experimental`) is an independent, experimental fork of [Immich](https://github.com/immich-app/immich) built for macOS on Apple Silicon. It preserves full API and protocol compatibility with upstream Immich mobile and SDK clients while re-engineering video playback, Trickplay scrubbing, native Apple Silicon ML/OCR, multi-frame upright face recognition, persistent semantic search caching, and large-library uploads.

- **Upstream base:** `immich-app/immich` `main` @ `v4.0.0-rc.0` (`9fb8ce76f`)
- **Fork version:** `v0.8.0`
- **Runtime target:** Native macOS Server + ML on Apple Silicon (Neural Engine, CoreML, Metal GPU, VideoToolbox) backed by isolated Postgres 19 + Valkey containers

> **Disclaimer:** Lumina is not affiliated with, endorsed by, or supported by the Immich team. Do not open issues from this fork on upstream Immich's repository or Discord. Always keep a [3-2-1 backup](https://www.backblaze.com/blog/the-3-2-1-backup-strategy/) before running experimental builds against personal media.

---

## Benchmarks

<p align="center">
  <img src="design/lumina-benchmarks.png" alt="Lumina v0.8.0 Apple M4 Measured Benchmarks" width="100%" />
</p>

---

## What Lumina Changes Over Upstream Immich

| Area | Upstream Immich | Lumina (`v0.8.0`) |
| :--- | :--- | :--- |
| **4K MP4 Direct Play** | Trailing-`moov` MP4/MOV recordings (DJI, iPhone, cinema cameras) require multiple HTTP range seeks or pre-transcoding. | **Zero-copy Rust virtual MP4 faststart** (`~1 ms` atom plan on 250 MB 4K clips, LRU-cached HTTP Range remapping, zero disk copies). |
| **Adaptive HLS Live Transcoding** | VideoToolbox transcodes copy frames through CPU RAM, emit B-frames, and suffer TTFB ABR downgrades. | **Zero-copy `scale_vt` + low-latency VideoToolbox** (`-prio_speed 1 -bf 0`), TTFB-immune ABR controller, and race-free segment handoff. |
| **Video Trickplay Scrubbing** | Timestamp-only tooltip when hovering over the video progress bar. | **Jellyfin-style tiled Trickplay sprites** with dedicated `VideoTrickplay` queue, full **Admin Trickplay Settings**, **zero-decode BSF keyframe-drop + VideoToolbox** (`33×` faster on 4K60), midpoint sampling, and HiDPI hover cards. |
| **Video Player UI** | Defaults to transcoded playback; hardcoded `HD` gear badge. | **Defaults to Original (Source)** with 1-shot HLS fallback, dynamic **`8K`/`4K`/`2K`/`HD` badge**, quick speed chips (`0.5×`–`2×`), `0.25×`–`3×` fine slider, PiP, gestures, and **Stats for Nerds**. |
| **OCR Engine & Photo Overlay** | CPU ONNX PaddleOCR with thick solid blue bounding boxes and ghosted hover text. | **Compiled Swift Apple Vision ANE OCR** (`apple-vision` default on Apple Silicon, `apple-vision-fast` `~20 ms/photo`, 3-card Admin engine selector) + **Apple Live Text overlay** (translucent wash, native `::selection`, floating **Copy all** pill). |
| **Video Semantic Search & Faces** | Runs CLIP and face detection on frame 0 only; unassigned video faces crop frame 0; tilted faces stay sideways. | **30-frame temporal video AI** (L2-normalized CLIP pooling + cosine-clustered face recognition), **upright best-frame preference**, **eye-landmark auto-straightening**, and exact `GET /api/faces/:id/frame` previews in **Edit faces**. |
| **Search History & CLIP Cache** | In-memory 5-term history lost on refresh; RAM-only embedding cache triggers `8–10 s` cold CLIP reloads. | **Persistent per-user search history** (default `5` shown, `10,000` stored, searchable while typing) + **Permanent PostgreSQL CLIP text-vector cache** (`~2 ms` repeat searches even after server restarts). |
| **Large Uploads & Live Queues** | Eager directory scans, Chromium WASM OOM (`Error code: 5`), 3s queue polling, missing `prioritized` & `paused` counts. | **Lazy 20-file streaming directory traversal**, pooled single-WASM SHA-1 Workers, **1s live queue polling** (`staleTime: 0`), accurate `prioritized` + `paused` waiting counts, and live browser-upload queue banner. |
| **Session & Memory Reliability** | Shared `immich_*` cookies log out co-hosted instances on the same host; manual `Generate Memories` skips days after an early high-water mark. | **Namespaced `lumina_*` auth cookies** (run Lumina side-by-side with stock Immich on `localhost` without logout collisions) + **idempotent forced manual memory generation** across the `±3 day` window. |
| **Isolation & Configurability** | Single-instance defaults that collide with production Immich ports. | **Isolated side-by-side stack** (`3283`/`3004`/`5433`/`6380`); every new Lumina subsystem exposes **Admin GUI controls**, **Admin JSON config**, and **`IMMICH_CONFIG_*` env vars**. |

---

## Technical Highlights

### 1. Video Playback, Rust Faststart & Trickplay
- **Rust Virtual Faststart (`@immich/native-core`):** Parses MP4/MOV atoms in Rust (`~1 ms` on 250 MB 4K clips) and remaps HTTP Range slices in memory (`server/src/utils/faststart.ts`) without rewriting original files.
- **Dedicated Trickplay Pipeline (`QueueName.VideoTrickplay`):** Runs automatically on new video uploads and manages bulk generation in `/admin/queues` (**Missing**, **All**, **Pause**, **Clear**). Uses two-stage zero-decode bitstream keyframe-drop (`-c:v copy -bsf:v noise=drop=not(key)` → VideoToolbox HW decode) for 4K and `> 2m` videos, and midpoint-sampled software decode (`<= 2m` non-4K) to avoid 3s GOP smearing and `t=0` white flashes. Stored beside thumbnails with zero DB migrations.

### 2. Apple Silicon Native ML, Vision ANE OCR & Upright Face AI
- **Native Swift Apple Vision OCR (`libvision_ocr.dylib`):** Loaded in-process via `ctypes` (GIL-releasing, zero extra Python deps) with automatic `.accurate` → `.fast` fallback and a 3-card Admin Engine Selector alongside PaddleOCR ONNX.
- **Multi-Frame Video AI & Auto-Straightening:** Samples up to 30 frames per video for CLIP pooling and face clustering. Emits SCRFD eye-landmark `rollAngle` from ML (`machine-learning/immich_ml/models/facial_recognition/recognition.py`), prefers upright/closer frames when picking each cluster's representative frame, stores roll metadata in `lumina_face_metadata`, straightens tilted person avatars via zero-black-corner FFmpeg `crop → rotate → crop`, and serves exact video face frames via `GET /api/faces/:id/frame` with `X-Face-Roll-Angle` canvas rotation in **Edit faces**.
- **Native Outside-Docker ML:** Runs Uvicorn natively on `127.0.0.1:3004` with `CoreMLExecutionProvider` (ANE + Metal), fork-safe macOS event loop, and media-volume `TMPDIR`/Metal caches.

### 3. Persistent Search History & PostgreSQL Text-Vector Cache
- **L1 + L2 CLIP Text-Vector Cache (`lumina_search_embedding_cache`):** Normalizes queries (`trim` + lowercase + collapsed whitespace), checks a 1,000-entry RAM `LRUMap`, then hits an indexed PostgreSQL table (`UPDATE ... RETURNING embedding` atomic hit bump), bypassing cold `8–10 s` ML model reloads on previously searched words.
- **Per-User History (`lumina_search_history`):** Instant `localStorage` hydration synced with PostgreSQL (`GET/POST/DELETE /api/search/history`). Shows top `recentLimit` (default `5`) when empty, searches across all `10,000` (or unlimited) saved terms while typing, resets the search input when navigating back to Home, and preserves cached text vectors when user history is cleared.

### 4. First-Class Configuration (GUI, JSON Config & Env Vars)
Every Lumina subsystem is configured via **Admin Settings**, Admin JSON import/export, and `IMMICH_CONFIG_*` environment variables (with automatic field-lock badges in the UI):

| Subsystem | Environment Variables | Defaults |
| :--- | :--- | :--- |
| **Search Cache & History** | `IMMICH_CONFIG_MACHINE_LEARNING_SEARCH_CACHE_{ENABLED,MAX_ENTRIES,HISTORY_ENABLED,RECENT_LIMIT,HISTORY_MAX_ENTRIES}` | `true`, `10000` (`0`=forever), `true`, `5`, `10000` (`0`=forever) |
| **Upright & Straightened Faces** | `IMMICH_CONFIG_MACHINE_LEARNING_FACIAL_RECOGNITION_{PREFER_UPRIGHT_FACES,AUTO_STRAIGHTEN_THUMBNAILS,STRAIGHTEN_MIN_ANGLE}` | `true`, `true`, `10` (`0–45°`) |
| **Video Trickplay** | `IMMICH_CONFIG_TRICKPLAY_{ENABLED,TILE_SIZE,QUALITY,INTERVAL_SCALE,MAX_TILES,HARDWARE_ACCELERATION,GENERATE_ON_DEMAND}` | `true`, `320`, `85`, `1`, `1200`, `true`, `true` |
| **Trickplay Concurrency** | `IMMICH_CONFIG_JOB_VIDEO_TRICKPLAY_CONCURRENCY` | `4` |

---

## Architecture

```mermaid
flowchart LR
  Browser["Browser (Lumina Web SPA)"] -->|"HTTP / Range / HLS / Trickplay"| Server["Native NestJS Server (127.0.0.1:3283)"]
  Server --> Rust["@immich/native-core (Rust Virtual Faststart)"]
  Server --> FFmpeg["FFmpeg VideoToolbox + BSF Trickplay"]
  Server -->|"CoreML / Vision ANE OCR / SCRFD"| ML["Native Python ML (127.0.0.1:3004)"]
  Server --> PG["Isolated Postgres 19 + VectorChord (127.0.0.1:5433)"]
  Server --> Redis["Isolated Valkey / Redis (127.0.0.1:6380)"]
```

All services bind strictly to `127.0.0.1` on disjoint ports and `immich_exp_network`, leaving any production Immich instance (`2283` / `3003` / `5432` / `6379`) completely untouched.

---

## Quick Start (macOS Apple Silicon)

### Prerequisites
- **macOS on Apple Silicon** with `brew install ffmpeg vips webp`
- **`uv`** for the native Python CoreML + Apple Vision ML environment (`machine-learning/`)
- **Node.js + `pnpm`** and **Rust toolchain** (when rebuilding `@immich/native-core` with `LIBRARY_PATH=/opt/homebrew/opt/vips/lib`)
- **Docker** (runs only isolated `immich_exp_postgres` and `immich_exp_redis` containers)

### Commands

```bash
# Verify CoreML, VideoToolbox, and zero port collision with production Immich
./scripts/apple-silicon/immich-macos.sh doctor

# Start / stop / restart the full isolated stack (Postgres 5433 + Redis 6380 + Native ML 3004 + Server 3283)
pnpm start          # or: mise //:start   | ./scripts/apple-silicon/immich-macos.sh start
pnpm stop           # or: mise //:stop    | ./scripts/apple-silicon/immich-macos.sh stop
pnpm restart        # or: mise //:restart | ./scripts/apple-silicon/immich-macos.sh restart

# Start / stop / restart only the native server (keeps ML models and backing deps warm)
pnpm server:start   # or: mise //:start-server   | ./scripts/apple-silicon/immich-macos.sh start-server --background
pnpm server:stop    # or: mise //:stop-server    | ./scripts/apple-silicon/immich-macos.sh stop-server
pnpm server:restart # or: mise //:restart-server | ./scripts/apple-silicon/immich-macos.sh restart-server

# Check live service health and stream server/ML logs
pnpm status         # or: mise //:status  | ./scripts/apple-silicon/immich-macos.sh status
pnpm logs           # or: mise //:logs    | ./scripts/apple-silicon/immich-macos.sh logs

# Migrate from an official Immich server (read-only inspect, side-by-side clone, backup import, in-place cutover)
pnpm migrate inspect
pnpm migrate clone --media-mode hybrid   # dry-run; add --execute to run
```

Open **`http://127.0.0.1:3283/`**.

---

## Documentation & License

- **Migrating from Official Immich:** [`docs/migration-from-immich.md`](docs/migration-from-immich.md)
- **Isolated Side-by-Side Setup:** [`docs/isolated-environment.md`](docs/isolated-environment.md)
- **Apple Silicon Native Notes:** [`docs/apple-silicon-native.md`](docs/apple-silicon-native.md)
- **Upstream Project:** Built on [Immich](https://immich.app) ([`immich-app/immich`](https://github.com/immich-app/immich)) under the **GNU AGPL-3.0** license.
