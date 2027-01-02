<script lang="ts">
  import Thumbhash from '#lib/components/Thumbhash.svelte';
  import VideoRemoteViewer from '#lib/components/asset-viewer/VideoRemoteViewer.svelte';
  import FaceEditor from '#lib/components/asset-viewer/face-editor/FaceEditor.svelte';
  import { assetViewerFadeDuration } from '#lib/constants.ts';
  import { assetViewerManager } from '#lib/managers/asset-viewer-manager.svelte.ts';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { castManager } from '#lib/managers/cast-manager.svelte.ts';
  import { mediaCapabilitiesManager } from '#lib/managers/media-capabilities-manager.svelte.ts';
  import { createPreloadedQuery } from '#lib/queries/client.ts';
  import { getPublicConfigQuery } from '#lib/queries/config-public.query.ts';
  import {
    autoPlayVideo,
    loopVideo as loopVideoPreference,
    videoViewerMuted,
    videoViewerVolume,
  } from '#lib/stores/preferences.store.ts';
  import {
    getAssetHlsSessionUrl,
    getAssetHlsUrl,
    getAssetMediaUrl,
    getAssetPlaybackUrl,
    getAssetTrickplaySheetUrl,
    getAssetTrickplayUrl,
    getAssetVideoInfoUrl,
  } from '#lib/utils.ts';
  import { AssetMediaSize, type AssetResponseDto } from '@immich/sdk';
  import { LoadingSpinner, shortcuts } from '@immich/ui';
  import 'hls-video-element';
  import type HlsVideoElement from 'hls-video-element';
  import Hls, { AbrController, Events, type FragLoadedData, type FragLoadingData, type HlsConfig } from 'hls.js';
  import { onDestroy, onMount } from 'svelte';
  import { useSwipe, type SwipeCustomEvent } from 'svelte-gestures';
  import { fade } from 'svelte/transition';
  import VideoControlsBar from './video-player/VideoControlsBar.svelte';
  import VideoFeedbackOverlay from './video-player/VideoFeedbackOverlay.svelte';
  import VideoStatsForNerds from './video-player/VideoStatsForNerds.svelte';
  import type {
    QualityOption,
    TrickplayManifest,
    VideoFitMode,
    VideoPlaybackInfo,
    VideoStats,
  } from './video-player/types.ts';

  const query = createPreloadedQuery(getPublicConfigQuery);
  const publicConfig = $derived(query.data);

  interface Props {
    asset: AssetResponseDto;
    assetId: string;
    loopVideo: boolean;
    cacheKey: string | null;
    playOriginalVideo: boolean;
    extendedControls?: boolean;
    hasPreviousAsset?: boolean;
    hasNextAsset?: boolean;
    onPreviousAsset?: () => void;
    onNextAsset?: () => void;
    onVideoEnded?: () => void;
    onVideoStarted?: () => void;
    onClose?: () => void;
  }

  let {
    asset,
    assetId,
    loopVideo,
    cacheKey,
    playOriginalVideo,
    extendedControls = false,
    hasPreviousAsset,
    hasNextAsset,
    onPreviousAsset,
    onNextAsset,
    onVideoEnded = () => {},
    onVideoStarted = () => {},
    onClose = () => {},
  }: Props = $props();

  const canGoPrevious = $derived(hasPreviousAsset ?? Boolean(onPreviousAsset));
  const canGoNext = $derived(hasNextAsset ?? Boolean(onNextAsset));

  const parseAssetDuration = (value: string | number | null | undefined): number => {
    if (!value) {
      return 0;
    }
    if (typeof value === 'number') {
      return Number.isFinite(value) && value > 0 ? value / 1000 : 0;
    }
    const parts = value.split(':').map(Number);
    if (parts.length === 3 && parts.every((part) => Number.isFinite(part))) {
      return Math.max(0, parts[0] * 3600 + parts[1] * 60 + parts[2]);
    }
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num / 1000 : 0;
  };

  const getSafeDuration = (video: HTMLVideoElement | undefined): number => {
    if (video && Number.isFinite(video.duration) && video.duration > 0) {
      return video.duration;
    }
    return parseAssetDuration(asset.duration);
  };

  let containerElement: HTMLDivElement | undefined = $state();
  let videoPlayer: HTMLVideoElement | undefined = $state();
  let isLoading = $state(true);
  let hasLoadedMetadata = $state(false);
  let hasRenderedFrame = $state(false);
  let isPaused = $state(true);
  let currentTime = $state(0);
  let duration = $state(parseAssetDuration(asset.duration));
  let buffered: TimeRanges | null = $state(null);
  let playbackRate = $state(1);
  let previousRateBeforeBoost = $state(1);
  let isSpeedBoostActive = $state(false);
  let fitMode: VideoFitMode = $state('contain');
  let isAutoplayNext = $state(false);
  let isFullscreen = $state(false);
  let isSettingsOpen = $state(false);
  let showStatsForNerds = $state(false);
  let isScrubbing = $state(false);
  let showControls = $state(true);
  let hideControlsTimer: ReturnType<typeof setTimeout> | undefined;

  // Visual feedback states
  let showPlayFlash = $state(false);
  let playFlashTimer: ReturnType<typeof setTimeout> | undefined;
  let seekFeedback: { direction: 'left' | 'right'; seconds: number } | null = $state(null);
  let seekFeedbackTimer: ReturnType<typeof setTimeout> | undefined;
  let volumeFeedback: { volume: number; muted: boolean } | null = $state(null);
  let volumeFeedbackTimer: ReturnType<typeof setTimeout> | undefined;

  let clickTimer: ReturnType<typeof setTimeout> | undefined;
  let speedHoldTimer: ReturnType<typeof setTimeout> | undefined;
  let suppressNextClick = false;

  let isLiveTranscoding = $state(false);
  let selectedQualityMode = $state<string | number>('original');
  let videoInfo = $state<VideoPlaybackInfo | null>(null);
  let isPlaybackModeReady = $state(false);
  let availableQualities: QualityOption[] = $state([]);
  let trickplay = $state<TrickplayManifest | null>(null);
  let currentResolutionLabel = $state('');
  let videoWidth = $state(0);
  let videoHeight = $state(0);
  let droppedFramesCount = $state(0);
  let totalFramesCount = $state(0);

  let showVideo = $state(true);
  let hasFocused = $state(false);
  let hasAppliedInitialSettings = false;
  let hasAttemptedAutoplay = false;
  let hasNotifiedVideoStarted = false;
  let isLocalAutoplayMuted = $state(false);
  let activeSession: { assetId: string; id: string } | undefined;
  let pendingResume: { time: number; play: boolean } | null = null;
  let rebuildCount = 0;
  let hasOriginalFallbackTriggered = false;
  let lastLoadedDirectSrc = '';

  const clampVolume = (value: number): number => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1);
  let lastNonZeroVolume = clampVolume($videoViewerVolume) || 0.5;
  let statsUpdateTimer: ReturnType<typeof setInterval> | undefined;

  const MAX_REBUILDS = 1;
  const SESSION_ID_REGEX = /\/video\/stream\/([0-9a-f-]{36})\//;

  let containerWidth = $state(0);
  let containerHeight = $state(0);

  const DIRECT_PLAY_CONTAINERS = new Set(['.mp4', '.m4v', '.mov', '.webm']);

  const canBrowserDecodeCodec = (codecName: string, container: string | null): boolean => {
    if (typeof document === 'undefined') {
      return true;
    }
    const probe = document.createElement('video');
    const lower = codecName.toLowerCase();
    const isWebm = container === '.webm';
    switch (lower) {
      case 'h264':
      case 'avc1': {
        return !isWebm && probe.canPlayType('video/mp4; codecs="avc1.640028"') !== '';
      }
      case 'hevc':
      case 'h265':
      case 'hvc1':
      case 'hev1': {
        return !isWebm && probe.canPlayType('video/mp4; codecs="hvc1.1.6.L120.B0"') !== '';
      }
      case 'vp9': {
        return probe.canPlayType(isWebm ? 'video/webm; codecs="vp9"' : 'video/mp4; codecs="vp09.00.41.08"') !== '';
      }
      case 'vp8': {
        return isWebm && probe.canPlayType('video/webm; codecs="vp8"') !== '';
      }
      case 'av1': {
        return (
          probe.canPlayType(isWebm ? 'video/webm; codecs="av01.0.08M.08"' : 'video/mp4; codecs="av01.0.08M.08"') !== ''
        );
      }
      default: {
        return false;
      }
    }
  };

  const canDirectPlayVideo = (info: VideoPlaybackInfo): boolean => {
    // HDR (HLG/PQ/Dolby Vision) defaults to Live Transcoding for reliable SDR tone-mapping without browser flicker
    if (info.isHdr) {
      return false;
    }
    if (info.container && !DIRECT_PLAY_CONTAINERS.has(info.container)) {
      return false;
    }
    const pixFmt = info.pixelFormat?.toLowerCase() ?? '';
    if (
      pixFmt &&
      (pixFmt.includes('10') || pixFmt.includes('12') || pixFmt.includes('422') || pixFmt.includes('444'))
    ) {
      return false;
    }
    if (info.codecName && !canBrowserDecodeCodec(info.codecName, info.container)) {
      return false;
    }
    return true;
  };

  const applyDefaultPlaybackMode = (info: VideoPlaybackInfo | null) => {
    if (playOriginalVideo) {
      selectedQualityMode = 'original';
      isLiveTranscoding = false;
      return;
    }

    const directPlaySupported = !info || canDirectPlayVideo(info);
    if (!directPlaySupported) {
      if (publicConfig.ffmpeg.realtime.enabled) {
        isLiveTranscoding = true;
        selectedQualityMode = 'auto';
      } else if (info?.hasEncodedVideo) {
        isLiveTranscoding = false;
        selectedQualityMode = 'transcoded';
      } else {
        isLiveTranscoding = false;
        selectedQualityMode = 'original';
      }
      return;
    }

    isLiveTranscoding = false;
    selectedQualityMode = 'original';
  };

  let previousAssetId = assetId;
  let previousPlayOriginalVideo = playOriginalVideo;
  $effect(() => {
    if (assetId !== previousAssetId) {
      previousAssetId = assetId;
      previousPlayOriginalVideo = playOriginalVideo;
      pendingResume = null;
      hasOriginalFallbackTriggered = false;
      isLoading = true;
      isPaused = true;
      hasLoadedMetadata = false;
      hasRenderedFrame = false;
      isLocalAutoplayMuted = false;
      isSpeedBoostActive = false;
      suppressNextClick = false;
      videoInfo = null;
      isPlaybackModeReady = false;
      if (clickTimer) {
        clearTimeout(clickTimer);
        clickTimer = undefined;
      }
      if (speedHoldTimer) {
        clearTimeout(speedHoldTimer);
        speedHoldTimer = undefined;
      }
      currentTime = 0;
      duration = parseAssetDuration(asset.duration);
      buffered = null;
      trickplay = null;
      videoWidth = 0;
      videoHeight = 0;
      droppedFramesCount = 0;
      totalFramesCount = 0;
      currentResolutionLabel = '';
      updateQualitiesList();
      return;
    }

    if (playOriginalVideo !== previousPlayOriginalVideo) {
      previousPlayOriginalVideo = playOriginalVideo;
      applyDefaultPlaybackMode(videoInfo);
      updateQualitiesList(isHlsElement(videoPlayer) ? (videoPlayer.api ?? undefined) : undefined);
    }
  });

  $effect(() => {
    const currentId = assetId;
    if (!currentId) {
      videoInfo = null;
      isPlaybackModeReady = true;
      return;
    }

    const controller = new AbortController();
    isPlaybackModeReady = false;

    void fetch(getAssetVideoInfoUrl(currentId), { signal: controller.signal })
      .then((response) => (response.ok ? (response.json() as Promise<VideoPlaybackInfo>) : null))
      .then((info) => {
        if (controller.signal.aborted) {
          return;
        }
        videoInfo = info;
        applyDefaultPlaybackMode(info);
        isPlaybackModeReady = true;
        updateQualitiesList();
      })
      .catch(() => {
        if (controller.signal.aborted) {
          return;
        }
        videoInfo = null;
        applyDefaultPlaybackMode(null);
        isPlaybackModeReady = true;
        updateQualitiesList();
      });

    return () => controller.abort();
  });

  $effect(() => {
    const currentId = assetId;
    if (!currentId || !extendedControls) {
      trickplay = null;
      return;
    }

    const controller = new AbortController();
    trickplay = null;

    void fetch(getAssetTrickplayUrl(currentId), { signal: controller.signal })
      .then((response) => (response.ok ? (response.json() as Promise<TrickplayManifest>) : null))
      .then((manifest) => {
        if (controller.signal.aborted || !manifest || manifest.count <= 0) {
          return;
        }
        trickplay = manifest;
        const preload = new Image();
        preload.src = getAssetTrickplaySheetUrl(currentId, 0, manifest.generatedAt);
      })
      .catch(() => {});

    return () => controller.abort();
  });

  const effectiveLoop = $derived($loopVideoPreference && loopVideo && !isAutoplayNext);
  const isControlsVisible = $derived(showControls || isPaused || isSettingsOpen || isScrubbing);
  const shouldLimitDynamicRange = $derived(
    Boolean(videoInfo && (videoInfo.isHdr || videoInfo.colorPrimaries === 9 || videoInfo.colorPrimaries === 12)),
  );

  let useHls = $derived(
    isLiveTranscoding &&
      publicConfig.ffmpeg.realtime.enabled &&
      selectedQualityMode !== 'original' &&
      selectedQualityMode !== 'transcoded',
  );

  let assetFileUrl = $derived.by(() => {
    if (!isPlaybackModeReady) {
      return '';
    }
    if (selectedQualityMode === 'original') {
      return getAssetMediaUrl({ id: assetId, size: 'original', cacheKey });
    }
    if (selectedQualityMode === 'transcoded') {
      return getAssetPlaybackUrl({ id: assetId, cacheKey });
    }
    if (useHls) {
      return getAssetHlsUrl(assetId);
    }
    return getAssetMediaUrl({ id: assetId, size: 'original', cacheKey });
  });

  const activeQualityId = $derived.by(() => {
    if (typeof selectedQualityMode === 'number') {
      return `hls-${selectedQualityMode}`;
    }
    return selectedQualityMode;
  });

  class NoAbandonAbrController extends AbrController {
    private switchTarget = -1;
    private recentTransferBps = 0;
    private loadedMediaFrags = 0;
    private consecutiveSlowTranscodes = 0;

    protected override onFragLoading(_event: Events.FRAG_LOADING, data: FragLoadingData) {
      if (data.frag.sn === 'initSegment') {
        this.switchTarget = data.frag.level;
      }
    }

    protected override onFragLoaded(event: Events.FRAG_LOADED, data: FragLoadedData) {
      if (data.frag.sn !== 'initSegment') {
        this.switchTarget = -1;
        this.loadedMediaFrags += 1;
        const { loading, total } = data.frag.stats;
        if (total > 0 && loading.first > 0 && loading.end >= loading.first) {
          const transferMs = Math.max(1, loading.end - loading.first);
          const transferBps = (total * 8000) / transferMs;
          this.recentTransferBps =
            this.recentTransferBps > 0 ? this.recentTransferBps * 0.6 + transferBps * 0.4 : transferBps;
        }
        if (this.loadedMediaFrags > 1 && loading.start > 0 && loading.end > loading.start && data.frag.duration > 0) {
          const totalMs = loading.end - loading.start;
          if (totalMs > data.frag.duration * 1000 * 1.25) {
            this.consecutiveSlowTranscodes += 1;
          } else {
            this.consecutiveSlowTranscodes = 0;
          }
        }
      }
      super.onFragLoaded(event, data);
    }

    override get nextAutoLevel(): number {
      const level = super.nextAutoLevel;
      const target = this.hls.levels[this.switchTarget];
      if (target && level < this.switchTarget && target.loadError === 0 && target.fragmentError === 0) {
        return this.switchTarget;
      }
      const currentIdx =
        this.hls.currentLevel >= 0
          ? this.hls.currentLevel
          : this.hls.loadLevel >= 0
            ? this.hls.loadLevel
            : this.hls.startLevel;
      const currentLevel = this.hls.levels[currentIdx];
      if (currentLevel && currentLevel.loadError === 0 && currentLevel.fragmentError === 0) {
        // Hold initial startLevel for the first 2 segments to avoid killing FFmpeg mid-startup
        if (this.loadedMediaFrags < 2) {
          return currentIdx;
        }
        // Prevent TTFB-induced downswitches when wire transfer speed is fast and transcoding keeps up
        if (
          level < currentIdx &&
          this.consecutiveSlowTranscodes < 2 &&
          this.recentTransferBps >= currentLevel.bitrate * 1.15
        ) {
          return currentIdx;
        }
      }
      return level;
    }

    override set nextAutoLevel(level: number) {
      super.nextAutoLevel = level;
    }
  }

  const pickInitialHlsLevel = (levels: Hls['levels']) => {
    if (levels.length === 0) {
      return -1;
    }
    // Server already caps HLS variants at the source video's resolution, so the highest level matches original resolution
    return levels.length - 1;
  };

  const hlsConfig: Partial<HlsConfig> = {
    abrController: NoAbandonAbrController,
    autoStartLoad: false,
    startFragPrefetch: true,
    testBandwidth: false,
    abrEwmaDefaultEstimate: 25_000_000,
    abrBandWidthFactor: 0.85,
    abrBandWidthUpFactor: 0.7,
    maxStarvationDelay: 2,
    maxLoadingDelay: 2,
    highBufferWatchdogPeriod: 10,
    detectStallWithCurrentTimeMs: 10_000,
    maxBufferHole: 0.5,
    nudgeOffset: 0.1,
    nudgeMaxRetry: 5,
    maxBufferLength: 30,
    maxMaxBufferLength: 60,
    fragLoadPolicy: {
      default: {
        maxTimeToFirstByteMs: 30_000,
        maxLoadTimeMs: 60_000,
        timeoutRetry: { maxNumRetry: 5, retryDelayMs: 100, maxRetryDelayMs: 0 },
        errorRetry: { maxNumRetry: 3, retryDelayMs: 1000, maxRetryDelayMs: 8000 },
      },
    },
    useMediaCapabilities: false,
    xhrSetup: (xhr: XMLHttpRequest, url: string) => {
      const authenticatedUrl = new URL(url, location.origin);
      for (const [key, value] of Object.entries(authManager.params)) {
        if (value) {
          authenticatedUrl.searchParams.set(key, value as string);
        }
      }
      xhr.open('GET', authenticatedUrl.href);
      const targetPosition =
        pendingResume?.time ?? (videoPlayer && Number.isFinite(videoPlayer.currentTime) ? videoPlayer.currentTime : 0);
      if (authenticatedUrl.pathname.endsWith('/playlist.m3u8')) {
        xhr.setRequestHeader('x-immich-hls-pos', String(Math.max(0, targetPosition)));
      } else if (authenticatedUrl.pathname.endsWith('/init.mp4')) {
        xhr.setRequestHeader('x-immich-hls-msn', String(Math.max(0, Math.floor(targetPosition / 2))));
      }
    },
  };

  const releaseSession = () => {
    const session = activeSession;
    if (!session) {
      return;
    }
    activeSession = undefined;
    const url = getAssetHlsSessionUrl(session.assetId, session.id);
    void fetch(url, { method: 'DELETE' }).catch(() => console.warn('Failed to release HLS session', session));
  };

  const isHlsElement = (el: HTMLVideoElement | undefined): el is HlsVideoElement => {
    return el?.tagName === 'HLS-VIDEO';
  };

  const formatBitrate = (bitrate: number | undefined): string | undefined => {
    if (!bitrate || !Number.isFinite(bitrate) || bitrate <= 0) {
      return undefined;
    }
    if (bitrate >= 1_000_000) {
      return `${(bitrate / 1_000_000).toFixed(1)} Mbps`;
    }
    return `${Math.round(bitrate / 1000)} kbps`;
  };

  const updateQualitiesList = (hlsApi?: Hls) => {
    const list: QualityOption[] = [];

    const origShortSide = asset.width && asset.height ? Math.min(asset.width, asset.height) : (asset.height ?? 1080);
    const origLongSide = asset.width && asset.height ? Math.max(asset.width, asset.height) : (asset.height ?? 1080);
    const origLabel =
      origShortSide >= 4320 || origLongSide >= 7680
        ? 'Original (8K)'
        : origShortSide >= 2160 || origLongSide >= 3840
          ? 'Original (4K)'
          : origShortSide >= 1440
            ? 'Original (2K)'
            : origShortSide >= 1080
              ? 'Original (1080p)'
              : 'Original (Source)';
    const origDimensions = asset.width && asset.height ? `${asset.width}×${asset.height}` : undefined;
    const origMetaParts = [
      'Direct Play',
      origDimensions ?? 'Full quality',
      videoInfo?.isHdr ? 'HDR' : undefined,
    ].filter(Boolean);

    list.push({
      id: 'original',
      label: origLabel,
      description: origMetaParts.join(' · '),
      resolutionLabel: 'SOURCE',
      height: asset.height || undefined,
      width: asset.width || undefined,
    });

    if (publicConfig.ffmpeg.realtime.enabled) {
      list.push({
        id: 'auto',
        label: currentResolutionLabel ? `Auto (${currentResolutionLabel})` : 'Auto (Adaptive)',
        description: 'Adaptive HLS · Adjusts to network',
        resolutionLabel: currentResolutionLabel || 'HLS',
        isHls: true,
      });
    }

    if (hlsApi && hlsApi.levels && hlsApi.levels.length > 0) {
      const sortedLevels = hlsApi.levels
        .map((level, index) => ({ level, index }))
        .sort((a, b) => (b.level.height || 0) - (a.level.height || 0));

      for (const { level, index } of sortedLevels) {
        const height = level.height;
        const resName =
          height >= 2160 ? '4K 2160p' : height >= 1440 ? '2K 1440p' : height >= 720 ? `${height}p HD` : `${height}p`;
        const resBadge = height >= 2160 ? '4K' : height >= 1440 ? '2K' : height >= 720 ? 'HD' : undefined;
        const bitrateLabel = formatBitrate(level.bitrate);
        list.push({
          id: `hls-${index}`,
          label: resName,
          description: bitrateLabel ? `Live HLS · ${bitrateLabel}` : 'Live HLS stream',
          resolutionLabel: resBadge,
          height: level.height,
          width: level.width,
          bitrate: level.bitrate,
          codec: level.videoCodec,
          isHls: true,
          levelIndex: index,
        });
      }
    }

    const hasEncodedVideo = Boolean(videoInfo?.hasEncodedVideo);
    list.push({
      id: 'transcoded',
      label: 'Optimized (Web MP4)',
      description: hasEncodedVideo ? 'Pre-transcoded compatibility MP4' : 'Not available · No transcoded file',
      resolutionLabel: hasEncodedVideo ? 'MP4' : 'N/A',
      disabled: !hasEncodedVideo,
    });

    availableQualities = list;
  };

  const wireHlsListeners = (
    el: HlsVideoElement,
    currentAssetId: string,
    isAborted: () => boolean,
    resumeTime?: number,
  ) => {
    if (isAborted()) {
      return;
    }
    const api = el.api;
    if (!api) {
      return;
    }

    Object.defineProperty(api, 'nextLevel', {
      configurable: true,
      get: () => api.currentLevel,
      set: (level: number) => {
        api.currentLevel = level;
      },
    });

    // eslint-disable-next-line @typescript-eslint/no-misused-promises
    api.on(Hls.Events.MANIFEST_PARSED, async () => {
      if (isAborted()) {
        return;
      }
      api.stopLoad();
      const id = api.levels[0]?.url[0]?.match(SESSION_ID_REGEX)?.[1];
      if (id) {
        activeSession = { assetId: currentAssetId, id };
      }

      const keep = await mediaCapabilitiesManager.efficientLevels(api.levels);
      if (isAborted()) {
        releaseSession();
        return;
      }
      for (let i = api.levels.length - 1; i >= 0; i--) {
        if (!keep.has(i)) {
          api.removeLevel(i);
        }
      }

      updateQualitiesList(api);

      if (typeof selectedQualityMode === 'number' && selectedQualityMode < api.levels.length) {
        api.currentLevel = selectedQualityMode;
      } else {
        const initialLevel = pickInitialHlsLevel(api.levels);
        api.startLevel = initialLevel;
        api.nextLoadLevel = initialLevel;
      }

      api.startLoad(resumeTime ?? 0);
    });

    api.on(Hls.Events.LEVEL_SWITCHED, (_, data) => {
      if (isAborted()) {
        return;
      }
      const level = api.levels[data.level];
      if (level) {
        currentResolutionLabel = `${level.height}p`;
        updateQualitiesList(api);
      }
    });

    api.on(Hls.Events.FRAG_LOADED, () => {
      if (!isAborted()) {
        rebuildCount = 0;
      }
    });

    api.on(Hls.Events.ERROR, (_, data) => {
      if (isAborted()) {
        return;
      }
      if (
        !data.fatal ||
        data.details !== Hls.ErrorDetails.FRAG_LOAD_ERROR ||
        data.response?.code !== 404 ||
        rebuildCount++ >= MAX_REBUILDS
      ) {
        if (data.fatal && isLiveTranscoding) {
          console.warn('HLS stream fatal error, falling back to direct video stream');
          isLiveTranscoding = false;
          selectedQualityMode = hasOriginalFallbackTriggered && videoInfo?.hasEncodedVideo ? 'transcoded' : 'original';
        }
        return;
      }
      console.warn('Error loading segment, restarting session');
      activeSession = undefined;
      resumeTime = el.currentTime;
      el.load();
      queueMicrotask(() => wireHlsListeners(el, currentAssetId, isAborted, resumeTime));
    });
  };

  onMount(() => {
    showVideo = true;
    isFullscreen = Boolean(containerElement && document.fullscreenElement === containerElement);
    updateQualitiesList();

    statsUpdateTimer = setInterval(() => {
      if (videoPlayer && (isControlsVisible || showStatsForNerds)) {
        if (!isScrubbing) {
          currentTime = videoPlayer.currentTime;
        }
        duration = getSafeDuration(videoPlayer);
        buffered = videoPlayer.buffered;
        videoWidth = videoPlayer.videoWidth;
        videoHeight = videoPlayer.videoHeight;

        if (showStatsForNerds) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const quality = (videoPlayer as any).getVideoPlaybackQuality?.();
          if (quality) {
            droppedFramesCount = quality.droppedVideoFrames;
            totalFramesCount = quality.totalVideoFrames;
          }
        }
      }
    }, 500);
  });

  onDestroy(() => {
    if (statsUpdateTimer) {
      clearInterval(statsUpdateTimer);
    }
    if (hideControlsTimer) {
      clearTimeout(hideControlsTimer);
    }
    if (playFlashTimer) {
      clearTimeout(playFlashTimer);
    }
    if (clickTimer) {
      clearTimeout(clickTimer);
    }
    if (speedHoldTimer) {
      clearTimeout(speedHoldTimer);
    }
    removeEventListener('pointerup', handleVideoPointerUp);
    removeEventListener('pointercancel', handleVideoPointerCancel);
    if (seekFeedbackTimer) {
      clearTimeout(seekFeedbackTimer);
    }
    if (volumeFeedbackTimer) {
      clearTimeout(volumeFeedbackTimer);
    }
    releaseSession();
    if (videoPlayer) {
      videoPlayer.src = '';
    }
  });

  $effect(() => {
    let aborted = false;
    const el = videoPlayer;
    if (el && assetFileUrl) {
      hasFocused = false;
      hasLoadedMetadata = false;
      hasRenderedFrame = false;
      hasAppliedInitialSettings = false;
      hasAttemptedAutoplay = false;
      hasNotifiedVideoStarted = false;
      isLocalAutoplayMuted = false;
      isLoading = true;
      rebuildCount = 0;
      releaseSession();
      if (isHlsElement(el)) {
        lastLoadedDirectSrc = '';
        const resumeTime = pendingResume?.time;
        el.config = hlsConfig;
        el.src = assetFileUrl;
        queueMicrotask(() => wireHlsListeners(el, assetId, () => aborted, resumeTime));
      } else if (lastLoadedDirectSrc === '' || lastLoadedDirectSrc === assetFileUrl) {
        lastLoadedDirectSrc = assetFileUrl;
      } else {
        lastLoadedDirectSrc = assetFileUrl;
        el.load();
      }
    }
    return () => {
      aborted = true;
      if (el && isHlsElement(el)) {
        el.api?.destroy();
        el.src = '';
      }
      releaseSession();
    };
  });

  const onPagehide = (event: PageTransitionEvent) => {
    if (!event.persisted) {
      releaseSession();
    }
  };

  const onFullscreenChange = () => {
    isFullscreen = Boolean(containerElement && document.fullscreenElement === containerElement);
  };

  $effect(() => {
    window.addEventListener('pagehide', onPagehide);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      window.removeEventListener('pagehide', onPagehide);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
    };
  });

  const syncPlaybackProgress = () => {
    if (videoPlayer && !isScrubbing) {
      currentTime = videoPlayer.currentTime;
      duration = getSafeDuration(videoPlayer);
      buffered = videoPlayer.buffered;
    }
  };

  const resetHideControlsTimer = () => {
    if (!showControls) {
      syncPlaybackProgress();
    }
    showControls = true;
    if (hideControlsTimer) {
      clearTimeout(hideControlsTimer);
    }
    if (!isPaused && !isSettingsOpen && !isScrubbing) {
      hideControlsTimer = setTimeout(() => {
        showControls = false;
      }, 2500);
    }
  };

  const handleLoadedMetadata = (video: HTMLVideoElement) => {
    hasLoadedMetadata = true;
    duration = getSafeDuration(video);
    if (!hasAppliedInitialSettings) {
      hasAppliedInitialSettings = true;
      video.volume = clampVolume($videoViewerVolume);
      video.muted = $videoViewerMuted;
      if (!isSpeedBoostActive) {
        video.playbackRate = playbackRate;
      }
    }
    if (pendingResume) {
      const resume = pendingResume;
      pendingResume = null;
      if (Number.isFinite(resume.time) && resume.time > 0) {
        const maxDuration = getSafeDuration(video);
        video.currentTime = maxDuration > 0 ? Math.min(resume.time, maxDuration) : resume.time;
        currentTime = video.currentTime;
      }
      if (resume.play) {
        void video.play().catch(() => {
          isPaused = true;
        });
      }
    }
  };

  $effect(() => {
    const el = videoPlayer;
    if (!el || !isHlsElement(el)) {
      return;
    }
    const nativeEl = el.nativeEl;
    if (!nativeEl) {
      return;
    }
    nativeEl.style.transform = 'translateZ(0)';
    nativeEl.style.backfaceVisibility = 'hidden';
    if (shouldLimitDynamicRange) {
      nativeEl.style.setProperty('dynamic-range-limit', 'standard');
    } else {
      nativeEl.style.removeProperty('dynamic-range-limit');
    }
  });

  const handleLoadedData = (video: HTMLVideoElement) => {
    hasRenderedFrame = true;
    isLoading = false;
    if ($autoPlayVideo && video.paused && !pendingResume) {
      void handleCanPlay(video);
    }
  };

  const handleCanPlay = async (video: HTMLVideoElement) => {
    try {
      if (!hasAppliedInitialSettings) {
        hasAppliedInitialSettings = true;
        video.volume = clampVolume($videoViewerVolume);
        video.muted = $videoViewerMuted;
        if (!isSpeedBoostActive) {
          video.playbackRate = playbackRate;
        }
      }
      const shouldAutoplay = $autoPlayVideo && !pendingResume && !hasAttemptedAutoplay;
      if (shouldAutoplay || !video.paused) {
        if (shouldAutoplay) {
          hasAttemptedAutoplay = true;
        }
        await video.play();
        if (!hasNotifiedVideoStarted) {
          hasNotifiedVideoStarted = true;
          onVideoStarted();
        }
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        try {
          isLocalAutoplayMuted = true;
          video.muted = true;
          await video.play();
          if (!hasNotifiedVideoStarted) {
            hasNotifiedVideoStarted = true;
            onVideoStarted();
          }
        } catch {
          isPaused = true;
        }
      }
    } finally {
      isLoading = false;
    }
  };

  const handleNativeVolumeChange = (video: HTMLVideoElement) => {
    const safeVol = clampVolume(video.volume);
    if (safeVol > 0) {
      lastNonZeroVolume = safeVol;
    }
    if (safeVol !== $videoViewerVolume) {
      $videoViewerVolume = safeVol;
    }
    if (!isLocalAutoplayMuted && video.muted !== $videoViewerMuted) {
      $videoViewerMuted = video.muted;
    }
  };

  // Playback Controls
  const togglePlay = () => {
    if (!videoPlayer) {
      return;
    }
    if (videoPlayer.paused) {
      isPaused = false;
      flashPlayIcon(false);
      void videoPlayer.play().catch(() => {
        isPaused = true;
      });
    } else {
      videoPlayer.pause();
      isPaused = true;
      flashPlayIcon(true);
    }
    resetHideControlsTimer();
  };

  const flashPlayIcon = (paused: boolean) => {
    showPlayFlash = true;
    isPaused = paused;
    if (playFlashTimer) {
      clearTimeout(playFlashTimer);
    }
    playFlashTimer = setTimeout(() => {
      showPlayFlash = false;
    }, 400);
  };

  const seekRelative = (seconds: number) => {
    if (!videoPlayer) {
      return;
    }
    const maxDuration = getSafeDuration(videoPlayer) || duration;
    const newTime = Math.max(0, Math.min(maxDuration, videoPlayer.currentTime + seconds));
    videoPlayer.currentTime = newTime;
    currentTime = newTime;

    // Show seek feedback badge
    const direction = seconds < 0 ? 'left' : 'right';
    const currentFeedbackSeconds =
      seekFeedback?.direction === direction ? seekFeedback.seconds + Math.abs(seconds) : Math.abs(seconds);
    seekFeedback = { direction, seconds: currentFeedbackSeconds };

    if (seekFeedbackTimer) {
      clearTimeout(seekFeedbackTimer);
    }
    seekFeedbackTimer = setTimeout(() => {
      seekFeedback = null;
    }, 700);

    resetHideControlsTimer();
  };

  const handleSeek = (time: number) => {
    if (!videoPlayer) {
      return;
    }
    videoPlayer.currentTime = time;
    currentTime = time;
    resetHideControlsTimer();
  };

  const adjustVolume = (delta: number) => {
    if (!videoPlayer) {
      return;
    }
    const newVol = clampVolume(Math.round((videoPlayer.volume + delta) * 20) / 20);
    isLocalAutoplayMuted = false;
    videoPlayer.volume = newVol;
    if (newVol > 0) {
      lastNonZeroVolume = newVol;
    }
    $videoViewerVolume = newVol;
    if (newVol > 0 && videoPlayer.muted) {
      videoPlayer.muted = false;
      $videoViewerMuted = false;
    }

    volumeFeedback = { volume: newVol, muted: videoPlayer.muted };
    if (volumeFeedbackTimer) {
      clearTimeout(volumeFeedbackTimer);
    }
    volumeFeedbackTimer = setTimeout(() => {
      volumeFeedback = null;
    }, 1200);

    resetHideControlsTimer();
  };

  const handleVolumeChange = (newVol: number) => {
    if (!videoPlayer) {
      return;
    }
    const clamped = clampVolume(newVol);
    isLocalAutoplayMuted = false;
    videoPlayer.volume = clamped;
    if (clamped > 0) {
      lastNonZeroVolume = clamped;
    }
    $videoViewerVolume = clamped;
    if (clamped > 0 && videoPlayer.muted) {
      videoPlayer.muted = false;
      $videoViewerMuted = false;
    }
    resetHideControlsTimer();
  };

  const toggleMute = () => {
    if (!videoPlayer) {
      return;
    }
    isLocalAutoplayMuted = false;
    if (videoPlayer.muted || videoPlayer.volume === 0) {
      const restored = lastNonZeroVolume > 0 ? lastNonZeroVolume : 0.5;
      if (videoPlayer.volume === 0) {
        videoPlayer.volume = restored;
        $videoViewerVolume = restored;
      }
      videoPlayer.muted = false;
      $videoViewerMuted = false;
    } else {
      videoPlayer.muted = true;
      $videoViewerMuted = true;
    }

    volumeFeedback = { volume: videoPlayer.volume, muted: videoPlayer.muted };
    if (volumeFeedbackTimer) {
      clearTimeout(volumeFeedbackTimer);
    }
    volumeFeedbackTimer = setTimeout(() => {
      volumeFeedback = null;
    }, 1200);

    resetHideControlsTimer();
  };

  const handleSelectSpeed = (speed: number) => {
    playbackRate = speed;
    if (videoPlayer) {
      videoPlayer.playbackRate = speed;
    }
    resetHideControlsTimer();
  };

  const handleSelectQuality = (quality: QualityOption) => {
    if (!videoPlayer || quality.disabled) {
      return;
    }
    const curTime = videoPlayer.currentTime;
    const wasPlaying = !videoPlayer.paused;
    const wasUsingHls = useHls;
    const prevMode = selectedQualityMode;

    switch (quality.id) {
      case 'original': {
        if (prevMode !== 'original') {
          pendingResume = { time: curTime, play: wasPlaying };
        }
        selectedQualityMode = 'original';
        isLiveTranscoding = false;
        break;
      }
      case 'transcoded': {
        if (prevMode !== 'transcoded') {
          pendingResume = { time: curTime, play: wasPlaying };
        }
        selectedQualityMode = 'transcoded';
        isLiveTranscoding = false;
        break;
      }
      case 'auto': {
        if (!wasUsingHls) {
          pendingResume = { time: curTime, play: wasPlaying };
        }
        selectedQualityMode = 'auto';
        isLiveTranscoding = true;
        if (isHlsElement(videoPlayer) && videoPlayer.api) {
          videoPlayer.api.currentLevel = -1;
        }
        break;
      }
      default: {
        if (quality.isHls && quality.levelIndex !== undefined) {
          if (!wasUsingHls) {
            pendingResume = { time: curTime, play: wasPlaying };
          }
          selectedQualityMode = quality.levelIndex;
          isLiveTranscoding = true;
          if (isHlsElement(videoPlayer) && videoPlayer.api) {
            videoPlayer.api.currentLevel = quality.levelIndex;
          }
        }
      }
    }

    resetHideControlsTimer();
  };

  const toggleFullscreen = async () => {
    if (!containerElement) {
      return;
    }
    try {
      if (document.fullscreenElement === containerElement) {
        await document.exitFullscreen();
        isFullscreen = false;
      } else {
        await containerElement.requestFullscreen();
        isFullscreen = true;
      }
    } catch {
      // Fullscreen not permitted or failed
    }
    resetHideControlsTimer();
  };

  const togglePiP = async () => {
    if (!videoPlayer) {
      return;
    }
    try {
      const pipDoc = document as unknown as {
        pictureInPictureElement?: Element | null;
        pictureInPictureEnabled?: boolean;
        exitPictureInPicture?: () => Promise<void>;
      };
      const pipVideo = videoPlayer as unknown as { requestPictureInPicture?: () => Promise<void> };
      if (pipDoc.pictureInPictureElement && pipDoc.exitPictureInPicture) {
        await pipDoc.exitPictureInPicture();
      } else if (pipDoc.pictureInPictureEnabled && pipVideo.requestPictureInPicture) {
        await pipVideo.requestPictureInPicture();
      }
    } catch {
      // PiP not available or failed
    }
    resetHideControlsTimer();
  };

  const toggleFitMode = () => {
    fitMode = fitMode === 'contain' ? 'cover' : 'contain';
    resetHideControlsTimer();
  };

  const handleDirectVideoError = (video: HTMLVideoElement) => {
    if (selectedQualityMode === 'original' && !hasOriginalFallbackTriggered) {
      hasOriginalFallbackTriggered = true;
      pendingResume = { time: video.currentTime || 0, play: $autoPlayVideo || !video.paused };
      if (publicConfig.ffmpeg.realtime.enabled) {
        isLiveTranscoding = true;
        selectedQualityMode = 'auto';
        return;
      }
      if (videoInfo?.hasEncodedVideo) {
        isLiveTranscoding = false;
        selectedQualityMode = 'transcoded';
        return;
      }
    }
    isLoading = false;
  };

  const toggleLiveTranscoding = () => {
    if (videoPlayer) {
      pendingResume = { time: videoPlayer.currentTime, play: !videoPlayer.paused };
    }
    isLiveTranscoding = !isLiveTranscoding;
    selectedQualityMode = isLiveTranscoding ? 'auto' : 'original';
    resetHideControlsTimer();
  };

  const handleVideoPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) {
      return;
    }

    if (speedHoldTimer) {
      clearTimeout(speedHoldTimer);
      speedHoldTimer = undefined;
    }

    speedHoldTimer = setTimeout(() => {
      speedHoldTimer = undefined;
      if (videoPlayer && !videoPlayer.paused) {
        previousRateBeforeBoost = videoPlayer.playbackRate;
        videoPlayer.playbackRate = 2;
        isSpeedBoostActive = true;
        addEventListener('pointerup', handleVideoPointerUp, { once: true });
        addEventListener('pointercancel', handleVideoPointerCancel, { once: true });
      }
    }, 400);
  };

  const finishSpeedBoost = (shouldSuppressNextClick: boolean) => {
    removeEventListener('pointerup', handleVideoPointerUp);
    removeEventListener('pointercancel', handleVideoPointerCancel);
    if (speedHoldTimer) {
      clearTimeout(speedHoldTimer);
      speedHoldTimer = undefined;
    }
    if (isSpeedBoostActive) {
      isSpeedBoostActive = false;
      if (shouldSuppressNextClick) {
        suppressNextClick = true;
      }
      if (videoPlayer) {
        videoPlayer.playbackRate = previousRateBeforeBoost;
      }
    }
  };

  const handleVideoPointerUp = () => finishSpeedBoost(true);
  const handleVideoPointerCancel = () => finishSpeedBoost(false);

  const handleVideoAreaClick = (event: MouseEvent) => {
    if (isSpeedBoostActive || suppressNextClick) {
      suppressNextClick = false;
      return;
    }

    const rect = containerElement?.getBoundingClientRect();
    if (!rect) {
      return;
    }
    const relativeX = (event.clientX - rect.left) / rect.width;

    if (clickTimer) {
      // Double click detected!
      clearTimeout(clickTimer);
      clickTimer = undefined;

      if (relativeX < 0.35) {
        // Double click left: rewind 10s
        seekRelative(-10);
      } else if (relativeX > 0.65) {
        // Double click right: forward 10s
        seekRelative(10);
      } else {
        // Double click center: fullscreen
        void toggleFullscreen();
      }
    } else {
      // Wait to see if second click arrives
      clickTimer = setTimeout(() => {
        clickTimer = undefined;
        // Single click: toggle play/pause
        togglePlay();
      }, 250);
    }
  };

  const handleVideoEnded = () => {
    if (effectiveLoop) {
      if (videoPlayer) {
        videoPlayer.currentTime = 0;
        void videoPlayer.play().catch(() => {});
      }
      return;
    }
    onVideoEnded();
    if (isAutoplayNext) {
      onNextAsset?.();
    }
  };

  const onSwipe = (event: SwipeCustomEvent) => {
    if (event.detail.direction === 'left') {
      onNextAsset?.();
    } else if (event.detail.direction === 'right') {
      onPreviousAsset?.();
    }
  };

  const statsData: VideoStats = $derived.by(() => {
    const buf = buffered;
    let bufferHealthStr = '0s';
    if (buf && buf.length > 0) {
      const end = buf.end(buf.length - 1);
      bufferHealthStr = `${Math.max(0, end - currentTime).toFixed(1)}s`;
    }
    const activeHlsCodec = isHlsElement(videoPlayer)
      ? (videoPlayer.api?.levels?.[videoPlayer.api.currentLevel]?.videoCodec ??
        videoPlayer.api?.levels?.[0]?.videoCodec)
      : undefined;
    const directCodecLabel = videoInfo?.codecName
      ? `${videoInfo.codecName}${videoInfo.pixelFormat ? ` · ${videoInfo.pixelFormat}` : ''}${videoInfo.isHdr ? ' · HDR' : ''}`
      : 'mp4 / avc1';
    return {
      assetId: asset.id.slice(0, 13) + '...',
      viewport: `${containerWidth}x${containerHeight}`,
      currentResolution: `${videoWidth}x${videoHeight}`,
      optimalResolution: asset.width && asset.height ? `${asset.width}x${asset.height}` : 'Auto',
      droppedFrames: totalFramesCount > 0 ? `${droppedFramesCount} / ${totalFramesCount}` : '0',
      streamType: useHls
        ? 'HLS Live Transcode'
        : selectedQualityMode === 'original'
          ? 'Direct Play (Original)'
          : 'Optimized MP4 Stream',
      codecs: activeHlsCodec ?? directCodecLabel,
      currentTime: `${currentTime.toFixed(1)}s`,
      duration: `${duration.toFixed(1)}s`,
      bufferHealth: bufferHealthStr,
      volume: `${Math.round($videoViewerVolume * 100)}% (${$videoViewerMuted ? 'muted' : 'unmuted'})`,
      playbackRate: `${playbackRate}x`,
    };
  });

  $effect(() => {
    if (assetViewerManager.isFaceEditMode) {
      videoPlayer?.pause();
      isPaused = true;
    }
  });
  const whenNotFaceEditing = (action: () => void) => () => {
    if (!assetViewerManager.isFaceEditMode) {
      action();
    }
  };
</script>

<svelte:body
  {@attach shortcuts([
    {
      shortcut: { key: ' ' },
      onShortcut: whenNotFaceEditing(togglePlay),
    },
    {
      shortcut: { key: 'k' },
      onShortcut: whenNotFaceEditing(togglePlay),
    },
    {
      shortcut: { key: 'j' },
      onShortcut: whenNotFaceEditing(() => seekRelative(-10)),
    },
    {
      shortcut: { key: 'ArrowLeft', shift: true },
      onShortcut: whenNotFaceEditing(() => seekRelative(-5)),
    },
    {
      shortcut: { key: 'ArrowRight', shift: true },
      onShortcut: whenNotFaceEditing(() => seekRelative(5)),
    },
    {
      shortcut: { key: 'ArrowUp', shift: true },
      onShortcut: whenNotFaceEditing(() => adjustVolume(0.05)),
    },
    {
      shortcut: { key: 'ArrowDown', shift: true },
      onShortcut: whenNotFaceEditing(() => adjustVolume(-0.05)),
    },
    {
      shortcut: { key: 'm' },
      onShortcut: whenNotFaceEditing(toggleMute),
    },
    {
      shortcut: { key: 'F', shift: true },
      onShortcut: whenNotFaceEditing(() => {
        void toggleFullscreen();
      }),
    },
    {
      shortcut: { key: '[' },
      onShortcut: whenNotFaceEditing(() => seekRelative(-1 / 30)),
    },
    {
      shortcut: { key: ']' },
      onShortcut: whenNotFaceEditing(() => seekRelative(1 / 30)),
    },
    {
      shortcut: { key: '<', shift: true },
      onShortcut: whenNotFaceEditing(() => handleSelectSpeed(Math.max(0.25, playbackRate - 0.25))),
    },
    {
      shortcut: { key: '<' },
      onShortcut: whenNotFaceEditing(() => handleSelectSpeed(Math.max(0.25, playbackRate - 0.25))),
    },
    {
      shortcut: { key: '>', shift: true },
      onShortcut: whenNotFaceEditing(() => handleSelectSpeed(Math.min(3, playbackRate + 0.25))),
    },
    {
      shortcut: { key: '>' },
      onShortcut: whenNotFaceEditing(() => handleSelectSpeed(Math.min(3, playbackRate + 0.25))),
    },
  ])}
/>

{#if showVideo}
  <div
    bind:this={containerElement}
    role="region"
    aria-label="Video player"
    transition:fade={{ duration: assetViewerFadeDuration }}
    class="relative isolate flex size-full place-content-center place-items-center overflow-hidden bg-black select-none {showControls
      ? 'cursor-default'
      : 'cursor-none'}"
    bind:clientWidth={containerWidth}
    bind:clientHeight={containerHeight}
    onmousemove={resetHideControlsTimer}
    onmouseenter={resetHideControlsTimer}
  >
    {#if castManager.isCasting}
      <div class="h-full place-content-center place-items-center">
        <VideoRemoteViewer
          poster={getAssetMediaUrl({ id: assetId, size: AssetMediaSize.Preview, cacheKey })}
          {onVideoStarted}
          {onVideoEnded}
          {assetFileUrl}
        />
      </div>
    {:else}
      <div
        role="presentation"
        class="relative flex size-full items-center justify-center overflow-hidden"
        onclick={handleVideoAreaClick}
        onpointerdown={handleVideoPointerDown}
        onpointerup={handleVideoPointerUp}
        onpointercancel={handleVideoPointerCancel}
        onpointerleave={handleVideoPointerCancel}
      >
        {#if !hasRenderedFrame}
          <div class="pointer-events-none absolute inset-0 flex items-center justify-center">
            {#if asset.thumbhash}
              <Thumbhash
                base64ThumbHash={asset.thumbhash}
                class="size-full {fitMode === 'cover' ? 'object-cover' : 'object-contain'}"
              />
            {/if}
            <img
              src={getAssetMediaUrl({ id: asset.id, size: AssetMediaSize.Preview, cacheKey })}
              alt=""
              class="absolute size-full {fitMode === 'cover' ? 'object-cover' : 'object-contain'}"
            />
          </div>
        {/if}

        {#if useHls}
          <hls-video
            bind:this={videoPlayer}
            loop={effectiveLoop}
            muted={$videoViewerMuted || isLocalAutoplayMuted}
            autoplay={$autoPlayVideo}
            disablePictureInPicture={!extendedControls}
            playsinline
            {...useSwipe(onSwipe)}
            style:--media-object-fit={fitMode}
            class="size-full transform-gpu backface-hidden {fitMode === 'cover' ? 'object-cover' : 'object-contain'}"
            onloadedmetadata={(e: Event) => handleLoadedMetadata(e.currentTarget as HTMLVideoElement)}
            onloadeddata={(e: Event) => handleLoadedData(e.currentTarget as HTMLVideoElement)}
            oncanplay={(e: Event) => handleCanPlay(e.currentTarget as HTMLVideoElement)}
            onvolumechange={(e: Event) => handleNativeVolumeChange(e.currentTarget as HTMLVideoElement)}
            onplay={() => (isPaused = false)}
            onpause={() => {
              isPaused = true;
              syncPlaybackProgress();
            }}
            ontimeupdate={() => {
              if (videoPlayer && !isScrubbing && (isControlsVisible || showStatsForNerds)) {
                currentTime = videoPlayer.currentTime;
                buffered = videoPlayer.buffered;
              }
            }}
            onended={handleVideoEnded}
            onplaying={(e: Event) => {
              hasRenderedFrame = true;
              if (hasFocused) {
                return;
              }
              (e.currentTarget as HTMLElement).focus();
              hasFocused = true;
            }}
            onclose={onClose}
          ></hls-video>
        {:else}
          <video
            bind:this={videoPlayer}
            src={assetFileUrl || undefined}
            preload="auto"
            loop={effectiveLoop}
            muted={$videoViewerMuted || isLocalAutoplayMuted}
            autoplay={$autoPlayVideo}
            disablePictureInPicture={!extendedControls}
            playsinline
            {...useSwipe(onSwipe)}
            style:dynamic-range-limit={shouldLimitDynamicRange ? 'standard' : undefined}
            class="size-full transform-gpu backface-hidden {fitMode === 'cover' ? 'object-cover' : 'object-contain'}"
            onloadedmetadata={(e) => handleLoadedMetadata(e.currentTarget)}
            onloadeddata={(e) => handleLoadedData(e.currentTarget)}
            oncanplay={(e) => handleCanPlay(e.currentTarget)}
            onerror={(e) => handleDirectVideoError(e.currentTarget as HTMLVideoElement)}
            onvolumechange={(e) => handleNativeVolumeChange(e.currentTarget)}
            onplay={() => (isPaused = false)}
            onpause={() => {
              isPaused = true;
              syncPlaybackProgress();
            }}
            ontimeupdate={() => {
              if (videoPlayer && !isScrubbing && (isControlsVisible || showStatsForNerds)) {
                currentTime = videoPlayer.currentTime;
                buffered = videoPlayer.buffered;
              }
            }}
            onended={handleVideoEnded}
            onplaying={(e) => {
              hasRenderedFrame = true;
              if (hasFocused) {
                return;
              }
              e.currentTarget.focus();
              hasFocused = true;
            }}
            onclose={onClose}
            poster={getAssetMediaUrl({ id: asset.id, size: AssetMediaSize.Preview, cacheKey })}
          ></video>
        {/if}

        <!-- Interactive YouTube Feedback Overlay (Center play flash, double-click ripples, 2x hold, volume toast) -->
        <VideoFeedbackOverlay {showPlayFlash} {isPaused} {seekFeedback} {isSpeedBoostActive} {volumeFeedback} />
      </div>

      <!-- Stats for Nerds Overlay -->
      {#if showStatsForNerds}
        <VideoStatsForNerds stats={statsData} onClose={() => (showStatsForNerds = false)} />
      {/if}

      <!-- YouTube Controls Bar (Bottom) -->
      {#if extendedControls}
        <div
          class="absolute inset-x-0 bottom-0 z-30 transition-[opacity,visibility] duration-300 {isControlsVisible
            ? 'visible opacity-100'
            : 'pointer-events-none invisible opacity-0'}"
        >
          <VideoControlsBar
            {isPaused}
            {currentTime}
            {duration}
            {buffered}
            {trickplay}
            trickplaySheetUrl={(sheetIndex) => getAssetTrickplaySheetUrl(assetId, sheetIndex, trickplay?.generatedAt)}
            volume={$videoViewerVolume}
            isMuted={$videoViewerMuted || isLocalAutoplayMuted}
            {playbackRate}
            {fitMode}
            {isAutoplayNext}
            {isFullscreen}
            {isSettingsOpen}
            qualities={availableQualities}
            {activeQualityId}
            isLooping={$loopVideoPreference && loopVideo}
            {isLiveTranscoding}
            canLiveTranscode={publicConfig.ffmpeg.realtime.enabled}
            {showStatsForNerds}
            hasPreviousAsset={canGoPrevious}
            hasNextAsset={canGoNext}
            onTogglePlay={togglePlay}
            onPreviousAsset={() => onPreviousAsset?.()}
            onNextAsset={() => onNextAsset?.()}
            onSeek={handleSeek}
            onScrubStateChange={(scrubbing) => {
              isScrubbing = scrubbing;
              resetHideControlsTimer();
            }}
            onVolumeChange={handleVolumeChange}
            onToggleMute={toggleMute}
            onToggleAutoplayNext={() => (isAutoplayNext = !isAutoplayNext)}
            onTogglePiP={togglePiP}
            onToggleFitMode={toggleFitMode}
            onToggleSettings={() => {
              isSettingsOpen = !isSettingsOpen;
              resetHideControlsTimer();
            }}
            onCloseSettings={() => {
              isSettingsOpen = false;
              resetHideControlsTimer();
            }}
            onToggleFullscreen={toggleFullscreen}
            onSelectSpeed={handleSelectSpeed}
            onSelectQuality={handleSelectQuality}
            onToggleLoop={() => ($loopVideoPreference = !$loopVideoPreference)}
            onToggleLiveTranscoding={toggleLiveTranscoding}
            onToggleStatsForNerds={() => (showStatsForNerds = !showStatsForNerds)}
          />
        </div>
      {/if}

      <!-- Loading Spinner -->
      {#if isLoading}
        <div class="pointer-events-none absolute flex place-content-center place-items-center">
          <LoadingSpinner />
        </div>
      {/if}

      <!-- Face Editor Overlay -->
      {#if assetViewerManager.isFaceEditMode && videoPlayer && hasLoadedMetadata}
        <FaceEditor
          htmlElement={isHlsElement(videoPlayer) ? videoPlayer.nativeEl : videoPlayer}
          {containerWidth}
          {containerHeight}
          {assetId}
        />
      {/if}
    {/if}
  </div>
{/if}
