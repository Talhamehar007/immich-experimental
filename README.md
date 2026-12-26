<p align="center">
  <br/>
  <a href="https://opensource.org/license/agpl-v3"><img src="https://img.shields.io/badge/License-AGPL_v3-3F51B5?style=for-the-badge&labelColor=0F172A" alt="License: AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/Lumina-v0.5.1-38BDF8?style=for-the-badge&labelColor=0F172A" alt="Lumina v0.5.1">
  <img src="https://img.shields.io/badge/Immich_Fork-v4.0.0--rc.0-6366F1?style=for-the-badge&labelColor=0F172A" alt="Immich Fork v4.0.0-rc.0">
  <img src="https://img.shields.io/badge/Apple_Silicon-ANE_%2B_CoreML_%2B_VideoToolbox-F59E0B?style=for-the-badge&labelColor=0F172A" alt="Apple Silicon Accelerated">
  <br/><br/>
</p>

<p align="center">
  <img src="web/static/icon.svg" alt="Lumina Logo" width="108" />
</p>

<h1 align="center">Lumina <small>(<code>v0.5.1</code>)</small></h1>
<h3 align="center">An experimental, Apple Silicon-accelerated fork of <a href="https://github.com/immich-app/immich">Immich</a> — engineered for instant 4K playback, Jellyfin-style Trickplay scrubbing, native Apple Vision ANE OCR, and multi-frame video AI.</h3>

<p align="center">
  <img src="design/lumina-hero.jpg" alt="Lumina v0.4.2 — 4K Video Player, Trickplay Hover Scrubber, and Glassmorphic HUD" width="100%" />
</p>

---

## About This Fork

**Lumina** (`immich-experimental`) is an independent, experimental fork of the open-source [Immich](https://github.com/immich-app/immich) photo and video management platform. It keeps full API/protocol compatibility with upstream Immich mobile and SDK clients while re-engineering video playback, Apple Silicon ML/OCR acceleration, large-library uploads, and admin UX.

- **Upstream core base:** `immich-app/immich` `main` @ `v4.0.0-rc.0` (`85f70ad87`)
- **Independent versioning:** `v0.5.1` (full technical archive in [`CHANGELOG.md`](CHANGELOG.md))
- **Primary target:** macOS on Apple Silicon (M-series with Neural Engine, CoreML, Metal GPU, and VideoToolbox)

> **Disclaimer:** Lumina is not affiliated with, endorsed by, or supported by the Immich team. Please do not report issues from this fork on upstream Immich's repository or Discord. Always maintain a [3-2-1 backup strategy](https://www.backblaze.com/blog/the-3-2-1-backup-strategy/) before testing on primary data.

---

<p align="center">
  <img src="design/lumina-features.jpg" alt="Lumina Feature Showcase — Trickplay Scrubber, Apple Vision ANE OCR, and Video Trickplay Queue" width="100%" />
</p>

## What Lumina Enhances Over Upstream Immich

| Feature Area | Upstream Immich | Lumina (`v0.5.1`) |
| :--- | :--- | :--- |
| **Instant 4K Direct Play** | Trailing-`moov` MP4/MOV clips (DJI, iPhone, cinema cameras) require multiple HTTP range round-trips or pre-transcoding. | **Pure-Rust Virtual MP4 Faststart** (`~1 ms` plan on 250 MB 4K clips, zero disk copies) streams `moov` up front via LRU-cached HTTP Range remapping. |
| **Live HLS Cold Start** | VideoToolbox transcodes copy frames through CPU memory, emit B-frames, and suffer TTFB ABR downgrades. | **Zero-copy `scale_vt` + low-latency VideoToolbox** (`-prio_speed 1 -bf 0`), TTFB-immune `NoAbandonAbrController`, and race-free segment handoff. |
| **Video Trickplay & Hover Scrubbing** | Timestamp-only hover tooltip on the video scrubber. | **Jellyfin-style tiled Trickplay sprites** with dedicated `VideoTrickplay` queue, full **Admin Trickplay Settings**, **zero-decode BSF keyframe-drop + VideoToolbox** (20–33× faster), midpoint sampling, and HiDPI hover cards. |
| **Video Player UI/UX** | Defaults to transcoded playback; hardcoded `HD` gear badge; flat settings menu. | **Defaults to Original (Source) Direct Play** with 1-shot HLS fallback, glassmorphic HUD, 1-tap speed chips (`0.5x`–`2x`), `0.25x`–`3x` fine slider, dynamic **`8K`/`4K`/`2K`/`HD` badge**, PiP, gestures, and **Stats for Nerds**. |
| **OCR Engine & Live Text UI** | Two-stage ONNX PaddleOCR with thick solid blue borders and double-ghosted hover text. | **Compiled Swift Apple Vision ANE OCR** (`apple-vision` default on Apple Silicon, `apple-vision-fast` `~20 ms/photo`, 3-card Admin Engine Picker) + **Apple Live Text overlay** (subtle wash, crisp `::selection`, glass **Copy all** pill). |
| **Video Semantic Search & Faces** | Encodes/detects only 1 preview thumbnail per video; tilted/unassigned faces crop frame 0 sideways. | **Multi-frame video AI:** uniformly samples up to **30 frames** per video for L2-normalised CLIP pooling (`smart_search`) and cosine-clustered face recognition with **upright best-frame preference**, **eye-landmark auto-straightening** (`preferUprightFaces`, `autoStraightenThumbnails`, `straightenMinAngle`), and exact `GET /api/faces/:id/frame` previews. |
| **Search History & Text-Vector Cache** | In-memory 5-item history wiped on reload; RAM-only embedding cache triggers `8–10 s` CLIP text model reloads on cold start. | **Persistent per-user search history** (default `5` shown, `10,000` stored, searchable across full history) + **Permanent PostgreSQL CLIP text-vector cache** (`~1–5 ms` repeat queries even after restarts), configurable via Admin ML Settings, JSON config, and `IMMICH_CONFIG_MACHINE_LEARNING_SEARCH_CACHE_*` env vars. |
| **Apple Silicon Native ML** | Docker ML runs ONNX Runtime on CPU emulation without ANE/Metal. | **Native outside-Docker ML (`127.0.0.1:3004`)** with `CoreMLExecutionProvider` (ANE + Metal), fork-safe Uvicorn, and data-volume `TMPDIR`/Metal caches. |
| **Large Uploads & Queue UX** | Eager directory scans, WASM OOM crashes (`Error code: 5`), stale `/admin/queues` counts, and missing `prioritized` jobs. | **Lazy 20-file streaming directory traversal**, pooled single-WASM SHA-1 Workers, zero-handle total counter, **1s live queue polling** (`staleTime: 0`), `prioritized` waiting count fix, and live browser-upload queue banner. |
| **Lumina Branding & Isolation** | Upstream branding, `New update!` nags, fixed Backups link, and port collisions with production Immich. | Custom **Lumina** aperture branding & PWA icons, opt-in Backups sidebar toggle, env-lock-aware JSON config import, and **side-by-side isolated stack** (`3283`/`3004`/`5433`/`6380`). |

---

## Feature Deep-Dive

### 1. Video Playback, Rust Faststart & Jellyfin-Style Trickplay

- **Zero-Copy Rust Virtual Faststart:** `@immich/native-core` (`mp4FaststartPlan`) parses MP4/MOV atoms in Rust (`~1 ms` on 250 MB 4K clips) and remaps HTTP Range slices in memory (`server/src/utils/faststart.ts`), delivering instant direct-play starts on DJI/iPhone recordings without rewriting originals.
- **Dedicated Video Trickplay Pipeline (`QueueName.VideoTrickplay`):**
  - Runs automatically once on every uploaded video (`JobService.onDone`) and appears as its own **Generate video trickplay** card in `/admin/queues` (**Missing**, **All**, **Pause**, **Clear**) with live 1-second progress updates.
  - Fully configurable in **Admin Settings → Video Trickplay Settings**: master **Enabled** toggle, **Frame Density** (`Ultra-dense`, `Dense` default `0.5s–5s`, `Balanced`, `Lightweight`), **Tile Resolution** (`240px`/`320px`/`480px`), **JPEG Quality** (`1–100`), **Max Tiles** (`50–2000`), **Worker Concurrency** (default `4`), **VideoToolbox Hardware Acceleration**, and **Generate on First Play** fallback.
  - **Hybrid High-Speed Decode:** Uses a two-stage zero-decode bitstream keyframe-drop pipe (`-c:v copy -bsf:v noise=drop=not(key)` → VideoToolbox HW decode) for 4K and `> 2m` videos (preventing VP9/MKV CPU stalls and preserving portrait rotation metadata), and midpoint-sampled full decode (`sw+full`) for `<= 2m` non-4K clips (eliminating 3s GOP smearing and `t=0` white/black flash frames).
  - Stored cleanly beside thumbnails (`thumbs/<owner>/<id[0..1]>/<id[2..3]>/<id>_trickplay/`) with zero database migrations and shared-link support.
- **Refined Video Player:** Defaults to **Original (Source)** with automatic fallback to Adaptive HLS, dynamic **`8K` / `4K` / `2K` / `HD`** gear badge, glassmorphic HUD settings popover, quick speed chips + fine slider, PiP, gesture overlays, and live **Stats for Nerds**.

### 2. Apple Silicon Native AI & Apple Vision ANE OCR

- **Native Apple Vision ANE OCR (`libvision_ocr.dylib`):** Compiled Swift `VNRecognizeTextRequest` bridge loaded in-process via `ctypes` (zero extra Python dependencies, GIL-releasing). Defaults to `apple-vision` (Accurate ANE) on Apple Silicon with `apple-vision-fast` (`~20 ms/photo`), automatic `.accurate` → `.fast` fallback if macOS `aned` is constrained, and a 3-card **Admin OCR Engine Selector** alongside PaddleOCR ONNX.
- **Apple Live Text Photo Overlay:** Replaces harsh debug borders and double-ghosted hover text with a subtle translucent sky wash + `1px` inset hairline, native `::selection`, double-click span selection, and a floating glassmorphic **Copy all** pill.
- **Multi-Frame Video CLIP & Face Recognition:** Uniformly samples up to **30 frames** per video for temporal mean-pooled CLIP search vectors and cosine-clustered face recognition across scenes.
- **Persistent Search History & Permanent Text-Vector Cache:** Stores normalized CLIP text embeddings in PostgreSQL (`lumina_search_embedding_cache`) and per-user history (`lumina_search_history`) with instant substring search across up to `10,000` saved queries (or `0` = unlimited/forever). Fully configurable in **Admin Settings → Machine Learning → Search History & Embedding Cache**, Admin JSON config, and `IMMICH_CONFIG_MACHINE_LEARNING_SEARCH_CACHE_*` environment variables, with live cache hit counters and a one-click clear button. Clearing user history never deletes cached embeddings.
- **Apple Silicon Native Stack:** Runs both Server and ML natively outside Docker (`CoreMLExecutionProvider` + `h264_videotoolbox` / `hevc_videotoolbox` with `cwebp` fallback and `tonemapx` translation), redirecting `TMPDIR` and Metal/XDG shader caches to the media volume.

### 3. Web Performance, Streaming Uploads & Reliability

- **Crash-Proof Large Directory Uploads:** Streams nested directories lazily in 20-file batches with depth (`32`) and symlink-cycle guards, pre-open OS-junk filtering (`.DS_Store`, `._*`), concurrent zero-handle total counting, pooled single-WASM SHA-1 hash Workers (`2 MB` chunks, fixing Chromium `Error code: 5` OOM), `100 ms` throttled EMA progress & GPU `scaleX` bars, and automatic transient retries.
- **Live Queue Visibility & Timeline Crispness:** Fixed BullMQ `prioritized` waiting counts (`PersonGenerateThumbnail`), set `/admin/queues` to 1-second live polling (`staleTime: 0`) with a live browser-upload banner, eliminated Service Worker negative-cache thumbnail poisoning and scroll-triggered blur resets, and added automatic Open-GOP MP4 retry in `MediaRepository.getVideoFrame`.
- **Clean Lumina Branding & Admin UX:** Custom geometric aperture logo & PWA icons, clean server status without upstream update nags, opt-in Backups sidebar toggle (User Settings), and env-lock-aware Admin JSON config import.

---

## Apple M4 Measured Benchmarks

| Workload | Before / Baseline | Lumina (`v0.5.1`) on Apple M4 | Speedup |
| :--- | :--- | :--- | :--- |
| **4K MP4 Faststart Plan** (`250 MB` DJI clip) | Multi-RTT HTTP range seeks / pre-transcode | **`~1 ms`** (zero-copy Rust atom remap) | Instant cold start |
| **4K 60fps 10-bit HEVC Trickplay** (`65.3s` DJI) | `54.9 s` (full decode) | **`1.68 s`** (BSF keyframe-drop + VideoToolbox) | **33× faster** |
| **23-Min 1080p VP9 `.mkv` Trickplay** (`335 MB`) | `60–120s+` (VP9 CPU full-frame stall) | **`5.2 s`** (zero-decode BSF keyframe-drop) | **15–20× faster** |
| **Short 1080p Clip Trickplay** (`5.5s–20s`) | `3.0 s` (`vt+full` GPU readback) | **`75–250 ms`** (`sw+full` midpoint sampling) | **4× faster** |
| **Full Library Trickplay Backfill** (`946` videos) | — | **`946 / 946` (`0` failed)** | ~4 videos/sec |
| **Apple Vision ANE OCR** (`apple-vision-fast`) | ~200–400 ms (CPU ONNX PaddleOCR) | **`~20 ms/photo`** (Native Swift ANE) | **10–20× faster** |

---

## Architecture (Isolated Side-by-Side Apple Silicon Stack)

```mermaid
flowchart LR
  Browser["Browser (Lumina Web SPA)"] -->|"HTTP / Range / HLS / Trickplay"| Server["Native NestJS Server (127.0.0.1:3283)"]
  Server --> Rust["@immich/native-core (Rust Virtual Faststart)"]
  Server --> FFmpeg["FFmpeg VideoToolbox + BSF Trickplay"]
  Server -->|"CoreML / Vision ANE OCR"| ML["Native Python ML (127.0.0.1:3004)"]
  Server --> PG["Isolated Postgres 19 + VectorChord (127.0.0.1:5433)"]
  Server --> Redis["Isolated Valkey / Redis (127.0.0.1:6380)"]
```

All services bind strictly to `127.0.0.1` on disjoint ports and `immich_exp_network`, leaving any production Immich instance (`2283` / `3003` / `5432` / `6379`) completely untouched.

---

## Quick Start (macOS Apple Silicon)

### Prerequisites

- **macOS on Apple Silicon** with Homebrew `ffmpeg`, `vips`, and `webp` (`brew install ffmpeg vips webp`).
- **`uv`** for the native Python CoreML + Apple Vision ML environment (`machine-learning/`).
- **Node.js + `pnpm`** and **Rust toolchain** (when rebuilding `@immich/native-core` with `LIBRARY_PATH=/opt/homebrew/opt/vips/lib`).
- **Docker** (for isolated `immich_exp_postgres` and `immich_exp_redis` containers only — Server and ML run natively).

### Commands

```bash
# 1. Verify CoreML, VideoToolbox, and zero port collision with production Immich
./scripts/apple-silicon/immich-macos.sh doctor

# 2. Start isolated Postgres (5433) + Redis (6380), Native ML (3004), and Native Server (3283)
./scripts/apple-silicon/immich-macos.sh start

# 3. Check live service health and isolation status
./scripts/apple-silicon/immich-macos.sh status

# 4. Stream server and ML logs
./scripts/apple-silicon/immich-macos.sh logs
```

Open **`http://127.0.0.1:3283/`** in your browser.

---

## Documentation & License

- **Detailed Change Archive:** [`CHANGELOG.md`](CHANGELOG.md)
- **Isolated Side-by-Side Guide:** [`docs/isolated-environment.md`](docs/isolated-environment.md)
- **Apple Silicon Native Notes:** [`docs/apple-silicon-native.md`](docs/apple-silicon-native.md)
- **Upstream Immich:** Built on [Immich](https://immich.app) ([`immich-app/immich`](https://github.com/immich-app/immich)) under the **GNU AGPL-3.0** license.
