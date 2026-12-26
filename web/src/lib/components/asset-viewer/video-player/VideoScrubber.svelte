<script lang="ts">
  import type { TrickplayManifest } from './types';

  interface Props {
    currentTime: number;
    duration: number;
    buffered: TimeRanges | null;
    trickplay?: TrickplayManifest | null;
    trickplaySheetUrl?: (sheetIndex: number) => string;
    onSeek: (time: number) => void;
    onScrubStateChange?: (isScrubbing: boolean) => void;
  }

  let {
    currentTime,
    duration,
    buffered,
    trickplay = null,
    trickplaySheetUrl,
    onSeek,
    onScrubStateChange = () => {},
  }: Props = $props();

  const MAX_PREVIEW_SIDE = 192;

  let trackElement: HTMLDivElement | undefined = $state();
  let isDragging = $state(false);
  let isHovering = $state(false);
  let hoverX = $state(0);
  let hoverTime = $state(0);
  let dragTime = $state(0);

  const safeDuration = $derived(Number.isFinite(duration) && duration > 0 ? duration : 0);
  const displayTime = $derived(isDragging ? dragTime : currentTime);
  const progressPercent = $derived(
    safeDuration > 0 ? Math.min(100, Math.max(0, (displayTime / safeDuration) * 100)) : 0,
  );

  const trickplayPreview = $derived.by(() => {
    if (!trickplay || !trickplaySheetUrl || trickplay.count <= 0 || trickplay.interval <= 0) {
      return null;
    }

    const scale = MAX_PREVIEW_SIDE / Math.max(trickplay.width, trickplay.height);
    const displayWidth = Math.round(trickplay.width * scale);
    const displayHeight = Math.round(trickplay.height * scale);

    const tileIndex = Math.min(trickplay.count - 1, Math.max(0, Math.floor(hoverTime / trickplay.interval)));
    const perSheet = trickplay.cols * trickplay.rows;
    const sheetIndex = Math.min(trickplay.sheets - 1, Math.floor(tileIndex / perSheet));
    const indexInSheet = tileIndex % perSheet;
    const col = indexInSheet % trickplay.cols;
    const row = Math.floor(indexInSheet / trickplay.cols);

    const trackWidth = trackElement?.clientWidth || 0;
    const halfWidth = displayWidth / 2;
    const clampedX =
      trackWidth > displayWidth ? Math.min(trackWidth - halfWidth, Math.max(halfWidth, hoverX)) : hoverX;

    return {
      url: trickplaySheetUrl(sheetIndex),
      displayWidth,
      displayHeight,
      bgWidth: trickplay.cols * displayWidth,
      bgHeight: trickplay.rows * displayHeight,
      bgX: -(col * displayWidth),
      bgY: -(row * displayHeight),
      left: clampedX,
    };
  });

  const bufferedPercent = $derived.by(() => {
    if (!buffered || buffered.length === 0 || safeDuration <= 0) {
      return 0;
    }
    let maxBuffered = 0;
    for (let i = 0; i < buffered.length; i++) {
      const end = buffered.end(i);
      if (Number.isFinite(end) && end > maxBuffered) {
        maxBuffered = end;
      }
    }
    return Math.min(100, Math.max(0, (maxBuffered / safeDuration) * 100));
  });

  const formatTime = (seconds: number) => {
    if (!Number.isFinite(seconds) || seconds < 0) {
      return '0:00';
    }
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    const sStr = s < 10 ? '0' + s : String(s);
    if (h > 0) {
      const mStr = m < 10 ? '0' + m : String(m);
      return `${h}:${mStr}:${sStr}`;
    }
    return `${m}:${sStr}`;
  };

  const getPositionFromPointer = (event: PointerEvent): { offsetX: number; time: number } | null => {
    if (!trackElement || safeDuration <= 0) {
      return null;
    }
    const rect = trackElement.getBoundingClientRect();
    if (rect.width <= 0) {
      return null;
    }
    const offsetX = Math.max(0, Math.min(event.clientX - rect.left, rect.width));
    const percent = offsetX / rect.width;
    return { offsetX, time: percent * safeDuration };
  };

  const handlePointerDown = (event: PointerEvent) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    const pos = getPositionFromPointer(event);
    if (!pos) {
      return;
    }
    isDragging = true;
    onScrubStateChange(true);
    trackElement?.setPointerCapture(event.pointerId);
    hoverX = pos.offsetX;
    hoverTime = pos.time;
    dragTime = pos.time;
    onSeek(dragTime);
  };

  const handlePointerMove = (event: PointerEvent) => {
    const pos = getPositionFromPointer(event);
    if (!pos) {
      return;
    }
    hoverX = pos.offsetX;
    hoverTime = pos.time;

    if (isDragging) {
      dragTime = hoverTime;
      onSeek(dragTime);
    }
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (safeDuration <= 0) {
      return;
    }
    let nextTime: number | undefined;
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowDown': {
        nextTime = Math.max(0, currentTime - 5);
        break;
      }
      case 'ArrowRight':
      case 'ArrowUp': {
        nextTime = Math.min(safeDuration, currentTime + 5);
        break;
      }
      case 'PageDown': {
        nextTime = Math.max(0, currentTime - 10);
        break;
      }
      case 'PageUp': {
        nextTime = Math.min(safeDuration, currentTime + 10);
        break;
      }
      case 'Home': {
        nextTime = 0;
        break;
      }
      case 'End': {
        nextTime = safeDuration;
        break;
      }
      default: {
        return;
      }
    }
    event.preventDefault();
    event.stopPropagation();
    onSeek(nextTime);
  };

  const handlePointerUp = (event: PointerEvent) => {
    if (isDragging) {
      isDragging = false;
      onScrubStateChange(false);
      try {
        trackElement?.releasePointerCapture(event.pointerId);
      } catch {
        // Pointer capture may have been lost
      }
      onSeek(dragTime);
    }
  };

  const handlePointerCancel = (event: PointerEvent) => {
    if (isDragging) {
      isDragging = false;
      onScrubStateChange(false);
      try {
        trackElement?.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore
      }
    }
  };
</script>

<!-- Outer interactive container with increased hit area for smooth scrubbing -->
<div
  bind:this={trackElement}
  role="slider"
  tabindex="0"
  aria-label="Video scrubber"
  aria-valuemin="0"
  aria-valuemax={safeDuration}
  aria-valuenow={displayTime}
  aria-valuetext={formatTime(displayTime)}
  class="group relative flex h-5 w-full cursor-pointer touch-none items-center select-none"
  onkeydown={handleKeyDown}
  onpointerdown={handlePointerDown}
  onpointermove={handlePointerMove}
  onpointerup={handlePointerUp}
  onpointercancel={handlePointerCancel}
  onpointerenter={() => (isHovering = true)}
  onpointerleave={() => (isHovering = false)}
>
  {#if (isHovering || isDragging) && duration > 0}
    {#if trickplayPreview}
      <div
        class="pointer-events-none absolute bottom-7 z-30 flex -translate-x-1/2 flex-col items-center gap-1.5"
        style:left="{trickplayPreview.left}px"
        data-testid="trickplay-preview"
      >
        <div
          class="relative overflow-hidden rounded-lg border border-white/25 bg-black shadow-2xl ring-1 ring-black/60"
          style:width="{trickplayPreview.displayWidth}px"
          style:height="{trickplayPreview.displayHeight}px"
          style:background-image={`url("${trickplayPreview.url}")`}
          style:background-size="{trickplayPreview.bgWidth}px {trickplayPreview.bgHeight}px"
          style:background-position="{trickplayPreview.bgX}px {trickplayPreview.bgY}px"
          style:background-repeat="no-repeat"
        >
          <div
            class="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/80 via-black/35 to-transparent px-2 pt-4 pb-1 text-center text-xs font-semibold text-white tabular-nums"
          >
            {formatTime(hoverTime)}
          </div>
        </div>
      </div>
    {:else}
      <div
        class="pointer-events-none absolute -top-8 z-30 -translate-x-1/2 rounded-sm bg-black/85 px-1.5 py-0.5 text-xs font-semibold text-white tabular-nums shadow-md backdrop-blur-xs transition-opacity duration-150"
        style:left="{hoverX}px"
      >
        {formatTime(hoverTime)}
      </div>
    {/if}
  {/if}

  <!-- Progress Track Container -->
  <div
    class="relative h-1 w-full overflow-hidden rounded-full bg-white/20 transition-all duration-150 group-hover:h-1.5 {isDragging
      ? 'h-1.5!'
      : ''}"
  >
    <!-- Buffered Track -->
    <div
      class="absolute inset-y-0 left-0 bg-white/40 transition-[width] duration-200"
      style:width="{bufferedPercent}%"
    ></div>

    <!-- Hover preview indicator -->
    {#if isHovering && !isDragging}
      <div
        class="absolute inset-y-0 left-0 bg-white/25"
        style:width="{(hoverX / (trackElement?.clientWidth || 1)) * 100}%"
      ></div>
    {/if}

    <!-- Played Track (Immich Theme) -->
    <div
      class="absolute inset-y-0 left-0 bg-primary transition-[width] duration-75"
      style:width="{progressPercent}%"
    ></div>
  </div>

  <!-- Scrubber Handle / Thumb (expands on hover/drag) -->
  <div
    class="pointer-events-none absolute top-1/2 -translate-1/2 rounded-full bg-primary shadow-sm transition-transform duration-150 {isHovering ||
    isDragging
      ? 'scale-100'
      : 'scale-0'}"
    style:left="{progressPercent}%"
    style:width="13px"
    style:height="13px"
  ></div>
</div>
