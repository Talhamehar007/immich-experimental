<p align="center">
  <br/>
  <a href="https://opensource.org/license/agpl-v3"><img src="https://img.shields.io/badge/License-AGPL_v3-blue.svg?color=3F51B5&style=for-the-badge&label=License&logoColor=000000&labelColor=ececec" alt="License: AGPLv3"></a>
  <img src="https://img.shields.io/badge/Lumina-v0.4.2-38BDF8?style=for-the-badge&logoColor=white&labelColor=0F172A" alt="Lumina v0.4.2">
  <img src="https://img.shields.io/badge/Apple_Silicon-CoreML_%2B_VideoToolbox-F59E0B?style=for-the-badge&logoColor=white&labelColor=0F172A" alt="Apple Silicon Accelerated">
  <br/>
  <br/>
</p>

<p align="center">
  <img
    src="web/static/icon.svg"
    alt="Lumina Logo"
    width="120"
  />
</p>
<h1 align="center">Lumina <small>(<code>v0.4.2</code>)</small></h1>
<h3 align="center">High-performance self-hosted photo &amp; video platform — Apple Silicon, Rust Faststart &amp; Instant 4K Playback Edition</h3>
<br/>

## About Lumina (`immich-experimental`)

**Lumina** (`immich-experimental`) is an independent, experimental fork of [Immich](https://github.com/immich-app/immich) built for **Apple Silicon**, **instant 4K video playback**, **multi-frame video AI**, and a **refined web UI**.

It is not affiliated with, endorsed by, or supported by the Immich team. Please do not file issues from this fork on upstream Immich's repository or Discord.

> **Experimental software:** Always maintain a [3-2-1 backup strategy](https://www.backblaze.com/blog/the-3-2-1-backup-strategy/) and test against a copy of your library before migrating primary data.

### Fork & Version Status

| | |
| :--- | :--- |
| **Lumina version** | `v0.4.2` (independent semantic versioning; preserves upstream protocol compatibility for mobile/SDK clients) |
| **Upstream core base** | `immich-app/immich` `main` @ `v4.0.0-rc.0` (`85f70ad87`, 2026-12-24) |
| **Divergence** | **0 behind** upstream `main` (tracked in [`CHANGELOG.md`](CHANGELOG.md)) |
| **Primary target** | macOS on Apple Silicon (M-series with CoreML / ANE / Metal GPU / VideoToolbox) |

---

## Key Enhancements Over Upstream Immich

| Capability | Upstream Immich | Lumina (`immich-experimental`) |
| :--- | :--- | :--- |
| **Instant 4K Direct Play (Rust Faststart)** | Trailing-`moov` MP4/MOV files (DJI, iPhone, cinema cameras) require multiple HTTP range round-trips or pre-transcoding before playback begins. | **Zero-copy pure-Rust virtual MP4 faststart** (`native/crates/native_core/src/mp4.rs` + `@immich/native-core` `mp4FaststartPlan`, ~1 ms plan time on 250 MB 4K clips) with LRU-cached HTTP Range remapping (`server/src/utils/faststart.ts`) that streams `moov` up front with zero disk copies. |
| **Live HLS Cold-Start Optimization** | VideoToolbox transcodes copy frames through CPU memory for scaling, use B-frames, and suffer TTFB-triggered ABR downgrades and prewarm segment-ready races. | **Zero-copy `scale_vt` + low-latency VideoToolbox** (`-prio_speed 1 -bf 0`), TTFB-immune `NoAbandonAbrController`, `x-immich-hls-position` / `x-immich-hls-init-segment` headers, and race-free `HlsService`/`TranscodingService` segment completion handoff. |
| **Video Player UI/UX, Trickplay & Default Source Quality** | Standard controls; defaults to transcoded streams with flat settings menu, hardcoded `HD` gear badge, and timestamp-only hover tooltip. | **Defaults to Original (Source) Direct Play** with automatic one-shot fallback to Adaptive HLS if native decoding fails. Features **Jellyfin-style Trickplay sprite previews** (generated automatically in the video thumbnail job via `-skip_frame nokey` with aspect-aware landscape/portrait HiDPI tiles and clamped YouTube/IINA hover cards), glassmorphic HUD settings menu with live stream status strip, **1-tap quick-speed chips** (`0.5x`–`2x`), `0.25x`–`3x` fine-tune slider/stepper, dynamic **`8K`/`4K`/`2K`/`HD` gear badge**, PiP, gesture overlays, and live **Stats for Nerds**. |
| **Video Semantic Search (CLIP)** | Encodes only a single preview frame per video. | **Multi-frame temporal CLIP pooling:** uniformly samples up to **30 frames** across the video and stores an L2-normalised mean-pooled vector in `smart_search`. |
| **Video Facial Recognition** | Detects faces only on the single preview thumbnail. | **Multi-frame face recognition & clustering:** runs detection across up to **30 sampled frames** and merges detections by cosine similarity. |
| **Native Apple Vision ANE OCR & Live Text Overlay** | Two-stage ONNX PaddleOCR with thick solid blue debug borders and double-ghosted hover text over photos. | **Compiled Swift `Vision` ANE OCR** (`apple-vision` default on Apple Silicon, `apple-vision-fast` ~20 ms/photo, 3-card Admin Engine Picker) plus a refined **Apple Live Text photo overlay** (subtle translucent wash, zero harsh borders or double-ghosted text, crisp native `::selection`, and glassmorphic **Copy All** floating pill). |
| **Apple Silicon Native ML** | Docker container runs ONNX Runtime on CPU emulation without ANE or Metal GPU. | **Native outside-Docker ML (`127.0.0.1:3004`):** `CoreMLExecutionProvider` (ANE + Metal GPU), in-process Uvicorn avoiding macOS `fork()` Mach-port crashes, and dedicated data-volume `TMPDIR` preventing boot-disk `ENOSPC`. |
| **Apple Silicon VideoToolbox** | Assumes Linux `/dev/dri`; WebP thumbnails and `tonemapx` filters fail on Homebrew FFmpeg. | **Native `h264_videotoolbox` / `hevc_videotoolbox`** with loop-safe `bin/ffmpeg` shim + `ffmpeg-videotoolbox.sh` (`cwebp` fallback, `tonemapx` translation, and single-frame PNG thumbnail stability). |
| **Timeline & Thumbnail Reliability** | Scroll-driven prop updates and negative SW caching could leave tiles stuck on blurry thumbhashes. | Fixed Service Worker 5-min negative caching and stale cancel races, added `Image.svelte` `complete` fast-path & bounded retries, and guarded `Thumbnail.svelte`/`ImageThumbnail.svelte` `$effect.pre` resets against unchanged asset references. |
| **Branding, Sidebar & Admin UX** | Upstream Immich branding, `New update!` banner, always-visible Backups link, and JSON config import failing on env-locked fields. | Custom **Lumina `v0.4.2`** geometric aperture logo & PWA icons, clean server status without upstream update nags, **opt-in Backups sidebar toggle** (hidden by default; configurable in User Settings), and **env-lock-aware Admin JSON config import**. |
| **Side-by-Side Isolated Deployment** | Default ports (`2283`, `5432`, `6379`, `3003`) collide with an existing production Immich server. | **Zero-interference isolated stack:** `docker/docker-compose.isolated.yml` + `scripts/apple-silicon/immich-macos.sh` on loopback ports `3283` (Server), `3004` (Native ML), `5433` (Postgres), `6380` (Redis), and isolated `immich_exp_network`. |

### Additional Hardening & Reliability Fixes

- **Large-directory streaming uploads & live queue counts (`v0.2.2`–`v0.2.5`):** Replaced eager whole-tree file materialization with lazy `FileSystemDirectoryReader` streaming in 20-file batches with symlink-cycle/depth guards (`32` max), pre-open extension filtering (skipping `.DS_Store`, `._*`, and unsupported files without opening Chromium `File`/Mojo handles), and concurrent zero-handle filename counting (`countSupportedFilesInSnapshot` + `queuedBacklog`) so Upload Panel displays exact `Remaining` and `Processed / Total` counts across streamed directories; folded BullMQ `prioritized` jobs (`PersonGenerateThumbnail`) into `JobRepository.getJobCounts().waiting`, set `getQueuesQuery` to `staleTime: 0` + 1-second live polling with focus/reconnect refetch, and added a live browser-upload backlog banner in `/admin/queues`; summarized unsupported-file warnings to prevent toast floods, chunked direct multi-file uploads (`25`/batch), O(1) `ExecutorQueue` head-pointer dequeue, capped retained duplicate/error rows (`50`/`100`), and 250 ms throttled hash-worker progress posts.
- **Drag-and-drop & crash hardening (`v0.2.1`):** Fixed Chromium `Error code: 5` (V8/WASM OOM) by reusing a single `createSHA1()` WASM instance per pooled hash Worker with 2 MB chunks; fixed dropped/stuck drag-and-drop overlays by handling `dragover`/`dragleave`/`drop`/`blur`/`Escape` on `window` with synchronous `DataTransfer` snapshot capture and yielding fault-tolerant folder traversal; disabled forced `animate:flip` & `out:scale|global` timeline thrashing during `$isUploading`; deferred `FormData` allocation past duplicate checks; bounded Service Worker cached responses (`100` max, `30s` TTL).
- **Web performance & upload reliability (`v0.2.0`):** Guarded `GalleryViewer` against `viewport.width === 0` mount-time thundering-herd freezes on `/search`, removed per-tile permanent `document` listeners and `getBoundingClientRect()` forced layout reflows in `Thumbnail`, batched & throttled upload progress updates (`100ms`, EMA speed, GPU `scaleX` bars, capped 30 visible rows), pooled reusable SHA-1 WASM hash Workers, wired XHR `abort`/`timeout`, and added automatic retries for transient upload errors.
- **Background job resilience (`v0.2.0`):** Fixed `DatabaseRepository.releaseLock` closed-connection handling, raised BullMQ `lockDuration` (`120s`) / `maxStalledCount` (`3`) + graceful worker `teardown()`, and redirected Metal/XDG ML caches (`MTL_SHADER_CACHE_DIR`, `XDG_CACHE_HOME`) onto the data volume.
- **Bootstrap worker ordering:** `QueueService` defers starting BullMQ workers on `Microservices` until `ConfigInit` (`priority: 100`) completes, eliminating `Machine learning repository not been setup` failures on queued ML/OCR jobs at startup.
- **Data-volume temp directory:** Native server and ML services direct `TMPDIR`/`TEMP`/`TMP` to `${IMMICH_MEDIA_LOCATION}/tmp` and clean stale `immich-video-frames-*` folders on stop.
- **Video thumbnail streaming & Open-GOP fallback (`v0.2.4`):** `MediaRepository.getVideoFrame` disables Node `Writable` `autoDestroy`, skips VideoToolbox hwaccel for single-frame PNG extractions, and automatically retries without `-skip_frame nointra` when FFmpeg produces an empty frame buffer (fixing Open-GOP / Twitter-vork MP4s that previously failed with `VipsForeignLoad: buffer is not in a known format`).
- **Stale-chunk recovery & upload hardening:** Debounced single reload on post-deploy chunk errors, bounded upload hash timeouts, and `exiftool`/FFmpeg RAW preview fallbacks.

---

## Quick Start (macOS Apple Silicon, Isolated Stack)

```bash
# 1. Verify Apple Silicon acceleration (CoreML, VideoToolbox) and zero port collision with production
./scripts/apple-silicon/immich-macos.sh doctor

# 2. Start isolated Postgres (5433) + Redis (6380), Native CoreML ML (3004), and Native Server (3283)
./scripts/apple-silicon/immich-macos.sh start

# 3. Inspect runtime status and verify production isolation
./scripts/apple-silicon/immich-macos.sh status

# 4. View server and ML logs
./scripts/apple-silicon/immich-macos.sh logs
```

Open **`http://127.0.0.1:3283/`** in your browser.

### Prerequisites

- **macOS on Apple Silicon** with Homebrew `ffmpeg` (VideoToolbox) and `vips` (`brew install ffmpeg vips webp`).
- **`uv`** for managing the native Python CoreML ML environment (`machine-learning/`).
- **Node.js + `pnpm`** and **Rust toolchain** (when rebuilding `@immich/native-core` with `LIBRARY_PATH=/opt/homebrew/opt/vips/lib`).
- **Docker** (for isolated `immich_exp_postgres` and `immich_exp_redis` containers only — both Server and ML run natively outside Docker).

### Documentation & History

- Full technical change archive: [`CHANGELOG.md`](CHANGELOG.md)
- Isolated side-by-side environment guide: [`docs/isolated-environment.md`](docs/isolated-environment.md)
- Native Apple Silicon architecture notes: [`docs/apple-silicon-native.md`](docs/apple-silicon-native.md)

---

## Upstream Immich Reference

Lumina builds on the open-source [Immich](https://immich.app) core (AGPL-3.0). For upstream documentation and community resources, visit [docs.immich.app](https://docs.immich.app/).

<p align="center">
  <a href="https://github.com/immich-app/immich/graphs/contributors">
    <img src="https://contrib.rocks/image?repo=immich-app/immich" width="100%"/>
  </a>
</p>
