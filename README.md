<p align="center"> 
  <br/>
  <a href="https://opensource.org/license/agpl-v3"><img src="https://img.shields.io/badge/License-AGPL_v3-blue.svg?color=3F51B5&style=for-the-badge&label=License&logoColor=000000&labelColor=ececec" alt="License: AGPLv3"></a>
  <a href="https://discord.immich.app">
    <img src="https://img.shields.io/discord/979116623879368755.svg?label=Discord&logo=Discord&style=for-the-badge&logoColor=000000&labelColor=ececec" alt="Discord"/>
  </a>
  <br/>
  <br/>
</p>

<p align="center">
  <picture>
    <img
      src="design/immich-logo-stacked-light.svg"
      alt="Immich Logo"
      width="300"
    />
  </picture>
</p>
<h3 align="center">High performance self-hosted photo and video management solution — Experimental Apple Silicon & Advanced Video Edition</h3>
<br/>

## 🚀 About `immich-experimental`

**This is an unofficial, experimental fork of [Immich](https://github.com/immich-app/immich).**
It is not affiliated with, endorsed by, or supported by the Immich team. Upstream's Discord,
documentation and issue tracker do not cover this repository — please don't file fork bugs there.

It tracks upstream `main` and adds a set of opinionated capabilities aimed at **Apple Silicon**,
**full-video AI understanding**, and **advanced playback**.

> ⚠️ **Not production software.** This fork runs ahead-of-stable upstream code, adds an
> unreviewed native build step, and has not been through a full end-to-end test pass against
> a real library. Run it against a **copy** of your data, never your only copy, and take a
> database backup before the first start (schema migrations run automatically).

### Fork status

| | |
| :--- | :--- |
| **Upstream base** | `immich-app/immich` `main` @ `v4.0.0-rc.0` (`b3039cc2d`, 2026-12-07) |
| **Divergence** (as of 2026-12-08) | **16 commits ahead, 0 behind** upstream `main` |
| **Merge policy** | `git merge upstream/main` on a `sync/*` branch, conflicts resolved by hand, server + web typechecks and the touched unit suites must be green |
| **Platforms exercised** | macOS on Apple Silicon. Linux/Windows/x86 paths are untested in this fork |

### Key differences vs. upstream Immich

| Capability | Upstream Immich | `immich-experimental` (this fork) |
| :--- | :--- | :--- |
| **Video semantic search (CLIP)** | Encodes a single static preview frame per video, missing everything that happens later in the clip. | **Multi-frame temporal CLIP pooling:** samples up to **30 frames** uniformly across the duration, encodes each with CLIP, and stores an **L2-normalised mean-pooled** vector in `smart_search`. |
| **Video facial recognition** | Detects faces only on the single video preview image. | **Multi-frame face recognition and clustering:** detects faces in up to **30 sampled frames** and merges detections across frames by cosine similarity, keeping the highest-scoring bounding box and a combined embedding per person. |
| **Apple Silicon ML inference** | Runs in Linux containers, so ONNX Runtime is limited to CPU emulation — no ANE or Metal GPU. | **Native outside-Docker macOS ML:** `CoreMLExecutionProvider` (ANE + Metal GPU) with in-process Uvicorn to avoid the macOS `fork()` / Mach-port crash, plus an explicit `MACHINE_LEARNING_EXECUTION_PROVIDERS` override. |
| **Apple Silicon transcoding** | VideoToolbox device detection assumes Linux `/dev/dri`; HDR tone-mapping and WebP thumbnails fail on Homebrew ffmpeg. | **Native VideoToolbox** (`h264_videotoolbox` / `hevc_videotoolbox`) with macOS-aware device detection and CRF→`-q:v` mapping; an ffmpeg wrapper (`ffmpeg-videotoolbox.sh`) that encodes `.webp` outputs through `cwebp` when the local ffmpeg lacks `libwebp`, and translates unsupported `tonemapx` filters. |
| **Web video player** | Standard HTML5 `<video>` controls. | **Custom player suite:** adaptive HLS (`hls.js`) and direct streams, quality selector, speed slider (`0.25x`–`4x`), buffered-range scrubber, gesture/double-tap feedback overlays, Picture-in-Picture, live **Stats for Nerds** HUD, and non-conflicting keyboard shortcuts (`Shift+K/J/L/F/M/I/C/< / >`). |
| **Deploying next to a live Immich** | Default ports (`2283`, `5432`, `6379`, `3003`) collide with an existing instance. | **Isolated side-by-side stack:** `docker/docker-compose.isolated.yml` plus `scripts/apple-silicon/immich-macos.sh` on ports `3283` (server), `3004` (native ML), `5433` (Postgres), `6380` (Redis) and the `immich_exp_network` bridge, all loopback-bound. |

### Also included

- **Stale-chunk recovery** — a redeploy no longer strands open browser tabs: chunk-load failures trigger one debounced reload, and the server returns a clean `404` for missing `/_app/` assets instead of falling through to SSR.
- **Upload hardening** — a bounded hash timeout so a wedged worker can't hang an upload, and server error bodies surfaced as readable messages.
- **RAW support** — falls back to `exiftool` embedded previews when the decoder rejects a file, and to a single ffmpeg-decoded frame when native decoding fails.
- **Reproducible image decoding** — upstream v4's native `@immich/native-core` pipeline, which replaces the old sharp path.

### Known limitations

- **libvips is required** at build and run time for `@immich/native-core` (`brew install vips`; the build needs `LIBRARY_PATH=/opt/homebrew/opt/vips/lib`).
- **Upstream is a release candidate.** `v4.0.0-rc.0` is not a stable release; breaking changes can land any day.
- **No full e2e run.** The current merge is typechecked and unit-tested (server 362 tests, web player 8 tests) but has not been exercised against a real photo library.
- **Video AI is expensive.** A long video costs up to 30 CLIP encodings and 30 face-detection passes; tune `VIDEO_SAMPLE_FRAMES` or disable video smart search if that's too much for your hardware.
- **macOS-only guarantees.** The isolated stack, VideoToolbox wrapper and CoreML provider are macOS-specific.

### Quick start (macOS Apple Silicon, isolated stack)

```bash
# 1. Verify hardware acceleration (Metal, MPS, CoreML, VideoToolbox) and port isolation
./scripts/apple-silicon/immich-macos.sh doctor

# 2. Start isolated Postgres/Redis, native CoreML ML (port 3004) and the server (port 3283)
./scripts/apple-silicon/immich-macos.sh start

# 3. Inspect runtime state and isolation from production
./scripts/apple-silicon/immich-macos.sh status
```

Then open **`http://127.0.0.1:3283/`**.

Deeper notes: [`docs/isolated-environment.md`](docs/isolated-environment.md) and
[`docs/apple-silicon-native.md`](docs/apple-silicon-native.md).

---

<a href="https://immich.app">
<img src="design/immich-screenshots.png" title="Main Screenshot">
</a>
<br/>

<p align="center">
  <a href="readme_i18n/README_ca_ES.md">Català</a>
  <a href="readme_i18n/README_es_ES.md">Español</a>
  <a href="readme_i18n/README_fr_FR.md">Français</a>
  <a href="readme_i18n/README_it_IT.md">Italiano</a>
  <a href="readme_i18n/README_ja_JP.md">日本語</a>
  <a href="readme_i18n/README_ko_KR.md">한국어</a>
  <a href="readme_i18n/README_de_DE.md">Deutsch</a>
  <a href="readme_i18n/README_nl_NL.md">Nederlands</a>
  <a href="readme_i18n/README_tr_TR.md">Türkçe</a>
  <a href="readme_i18n/README_zh_CN.md">简体中文</a>
  <a href="readme_i18n/README_zh_TW.md">正體中文</a>
  <a href="readme_i18n/README_uk_UA.md">Українська</a>
  <a href="readme_i18n/README_ru_RU.md">Русский</a>
  <a href="readme_i18n/README_bg_BG.md">Български</a>
  <a href="readme_i18n/README_pl_PL.md">Polski</a>
  <a href="readme_i18n/README_pt_BR.md">Português Brasileiro</a>
  <a href="readme_i18n/README_sv_SE.md">Svenska</a>
  <a href="readme_i18n/README_ar_JO.md">العربية</a>
  <a href="readme_i18n/README_vi_VN.md">Tiếng Việt</a>
  <a href="readme_i18n/README_th_TH.md">ภาษาไทย</a>
  <a href="readme_i18n/README_ml_IN.md">മലയാളം</a>
</p>


> [!WARNING]
> ⚠️ Always follow [3-2-1](https://www.backblaze.com/blog/the-3-2-1-backup-strategy/) backup plan for your precious photos and videos!
> 
 

> [!NOTE]
> You can find the main documentation, including installation guides, at https://immich.app/.

## Links

- [Documentation](https://docs.immich.app/)
- [About](https://docs.immich.app/overview/introduction)
- [Installation](https://docs.immich.app/install/requirements)
- [Roadmap](https://immich.app/roadmap)
- [Demo](#demo)
- [Features](#features)
- [Translations](https://docs.immich.app/developer/translations)
- [Contributing](https://docs.immich.app/overview/support-the-project)


## Demo

Access the demo [here](https://demo.immich.app). For the mobile app, you can use `https://demo.immich.app` for the `Server Endpoint URL`.

### Login credentials

| Email           | Password |
| --------------- | -------- |
| demo@immich.app | demo     |

## Features

| Features                                     | Mobile | Web |
| :------------------------------------------- | ------ | --- |
| Upload and view videos and photos            | Yes    | Yes |
| Auto backup when the app is opened           | Yes    | N/A |
| Prevent duplication of assets                | Yes    | Yes |
| Selective album(s) for backup                | Yes    | N/A |
| Download photos and videos to local device   | Yes    | Yes |
| Multi-user support                           | Yes    | Yes |
| Album and Shared albums                      | Yes    | Yes |
| Scrubbable/draggable scrollbar               | Yes    | Yes |
| Support raw formats                          | Yes    | Yes |
| Metadata view (EXIF, map)                    | Yes    | Yes |
| Search by metadata, objects, faces, and CLIP | Yes    | Yes |
| Administrative functions (user management)   | No     | Yes |
| Background backup                            | Yes    | N/A |
| Virtual scroll                               | Yes    | Yes |
| OAuth support                                | Yes    | Yes |
| API Keys                                     | N/A    | Yes |
| LivePhoto/MotionPhoto backup and playback    | Yes    | Yes |
| Support 360 degree image display             | No     | Yes |
| User-defined storage structure               | Yes    | Yes |
| Public Sharing                               | Yes    | Yes |
| Archive and Favorites                        | Yes    | Yes |
| Global Map                                   | Yes    | Yes |
| Partner Sharing                              | Yes    | Yes |
| Facial recognition and clustering            | Yes    | Yes |
| Memories (x years ago)                       | Yes    | Yes |
| Offline support                              | Yes    | No  |
| Read-only gallery                            | Yes    | Yes |
| Stacked Photos                               | Yes    | Yes |
| Tags                                         | No     | Yes |
| Folder View                                  | Yes    | Yes |

## Translations

Read more about translations [here](https://docs.immich.app/developer/translations).

<a href="https://hosted.weblate.org/engage/immich/">
<img src="https://hosted.weblate.org/widget/immich/immich/multi-auto.svg" alt="Translation status" />
</a>

## Repository activity

![Activities](https://repobeats.axiom.co/api/embed/9e86d9dc3ddd137161f2f6d2e758d7863b1789cb.svg "Repobeats analytics image")

## Contributors

<a href="https://github.com/immich-app/immich/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=immich-app/immich" width="100%"/>
</a>
