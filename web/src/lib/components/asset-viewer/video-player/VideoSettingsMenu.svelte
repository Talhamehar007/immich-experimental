<script lang="ts">
  import { Icon } from '@immich/ui';
  import {
    mdiCheck,
    mdiChevronLeft,
    mdiChevronRight,
    mdiInformationOutline,
    mdiRepeat,
    mdiSpeedometer,
    mdiTune,
    mdiVideoWireless,
  } from '@mdi/js';
  import type { QualityOption, SpeedOption } from './types';

  interface Props {
    isOpen: boolean;
    currentSpeed: number;
    speeds?: SpeedOption[];
    qualities: QualityOption[];
    activeQualityId: string;
    isLooping: boolean;
    isLiveTranscoding: boolean;
    canLiveTranscode: boolean;
    showStatsForNerds: boolean;
    onClose: () => void;
    onSelectSpeed: (speed: number) => void;
    onSelectQuality: (quality: QualityOption) => void;
    onToggleLoop: () => void;
    onToggleLiveTranscoding: () => void;
    onToggleStatsForNerds: () => void;
  }

  const defaultSpeeds: SpeedOption[] = [
    { label: '0.25x', rate: 0.25 },
    { label: '0.5x', rate: 0.5 },
    { label: '0.75x', rate: 0.75 },
    { label: 'Normal', rate: 1 },
    { label: '1.25x', rate: 1.25 },
    { label: '1.5x', rate: 1.5 },
    { label: '1.75x', rate: 1.75 },
    { label: '2x', rate: 2 },
  ];

  const quickSpeeds: SpeedOption[] = [
    { label: '0.5x', rate: 0.5 },
    { label: '1x', rate: 1 },
    { label: '1.25x', rate: 1.25 },
    { label: '1.5x', rate: 1.5 },
    { label: '2x', rate: 2 },
  ];

  let {
    isOpen,
    currentSpeed,
    speeds = defaultSpeeds,
    qualities,
    activeQualityId,
    isLooping,
    isLiveTranscoding,
    canLiveTranscode,
    showStatsForNerds,
    onClose,
    onSelectSpeed,
    onSelectQuality,
    onToggleLoop,
    onToggleLiveTranscoding,
    onToggleStatsForNerds,
  }: Props = $props();

  let activeView: 'main' | 'quality' | 'speed' = $state('main');

  $effect(() => {
    if (!isOpen) {
      activeView = 'main';
      return;
    }

    const handleKeydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        event.stopPropagation();
        onClose();
      }
    };

    addEventListener('keydown', handleKeydown, { capture: true });
    return () => {
      removeEventListener('keydown', handleKeydown, true);
    };
  });

  const activeQuality = $derived(qualities.find((q) => q.id === activeQualityId) || qualities[0]);

  const speedLabel = $derived.by(() => {
    const match = speeds.find((s) => Math.abs(s.rate - currentSpeed) < 0.01);
    if (match) {
      return match.label;
    }
    return `${currentSpeed.toFixed(2).replace(/\.?0+$/, '')}x`;
  });

  const isCustomSpeed = $derived(Math.abs(currentSpeed - 1) >= 0.01);

  const streamModeMeta = $derived.by(() => {
    if (activeQuality?.id === 'original') {
      return {
        label: 'Direct Play · Source',
        dotClass: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]',
      };
    }
    if (isLiveTranscoding || activeQuality?.isHls || activeQuality?.id === 'auto') {
      return {
        label: 'Live Transcode · HLS',
        dotClass: 'bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.75)]',
      };
    }
    return {
      label: 'Optimized MP4',
      dotClass: 'bg-neutral-400',
    };
  });

  const activeHeaderTag = $derived.by(() => {
    if (!activeQuality) {
      return null;
    }
    const label = activeQuality.label;
    if (label.includes('8K') || label.includes('4320p')) {
      return { text: '8K', highlight: true };
    }
    if (label.includes('4K') || label.includes('2160p')) {
      return { text: '4K', highlight: true };
    }
    if (label.includes('2K') || label.includes('1440p')) {
      return { text: '2K', highlight: false };
    }
    if (activeQuality.resolutionLabel) {
      return { text: activeQuality.resolutionLabel, highlight: false };
    }
    return null;
  });

  const getBadgeTone = (badge: string | undefined) => {
    if (badge === 'SOURCE') {
      return 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/25';
    }
    if (badge === '4K' || badge === '8K') {
      return 'bg-amber-400/15 text-amber-300 ring-1 ring-amber-400/25';
    }
    if (badge === 'N/A') {
      return 'bg-white/5 text-neutral-500 ring-1 ring-white/8';
    }
    return 'bg-white/10 text-neutral-300 ring-1 ring-white/10';
  };

  const handleCustomSpeedDelta = (delta: number) => {
    const newSpeed = Math.min(3, Math.max(0.25, Math.round((currentSpeed + delta) * 20) / 20));
    onSelectSpeed(newSpeed);
  };
</script>

{#if isOpen}
  <button
    type="button"
    aria-label="Close settings"
    tabindex="-1"
    class="fixed inset-0 z-40 cursor-default bg-transparent"
    onclick={onClose}
  ></button>

  <div
    role="menu"
    aria-label="Video settings"
    class="animate-in fade-in zoom-in-95 absolute right-1 bottom-13 z-50 w-76 overflow-hidden rounded-2xl border border-white/12 bg-neutral-950/90 text-sm text-neutral-100 shadow-[0_24px_64px_-12px_rgba(0,0,0,0.85)] ring-1 ring-white/6 backdrop-blur-2xl transition-all duration-150 select-none ring-inset sm:w-80"
  >
    {#if activeView === 'main'}
      <div class="flex flex-col p-1.5">
        <div class="mb-1 flex items-center justify-between border-b border-white/8 px-2.5 pt-1.5 pb-2">
          <div class="flex items-center gap-2">
            <span class="inline-block size-1.5 rounded-full {streamModeMeta.dotClass}"></span>
            <span class="text-[11px] font-semibold tracking-wide text-neutral-300">{streamModeMeta.label}</span>
          </div>
          {#if activeHeaderTag}
            <span
              class="rounded-md px-1.5 py-0.5 text-[10px] leading-none font-bold tracking-wider uppercase {activeHeaderTag.highlight
                ? 'bg-amber-400/15 text-amber-300 ring-1 ring-amber-400/30'
                : 'bg-white/8 text-neutral-300 ring-1 ring-white/10'}"
            >
              {activeHeaderTag.text}
            </span>
          {/if}
        </div>

        <button
          type="button"
          class="group flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-white/8 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 active:bg-white/12"
          onclick={() => (activeView = 'quality')}
        >
          <div class="flex items-center gap-2.5">
            <span
              class="flex size-7 shrink-0 items-center justify-center rounded-lg bg-white/7 text-neutral-300 transition-colors group-hover:bg-white/12 group-hover:text-white"
            >
              <Icon icon={mdiTune} size="16" />
            </span>
            <span class="text-[13px] font-medium text-neutral-100">Quality</span>
          </div>
          <div class="flex items-center gap-1 text-xs text-neutral-300">
            <span class="max-w-32 truncate font-medium">{activeQuality?.label ?? 'Auto'}</span>
            <Icon
              icon={mdiChevronRight}
              size="17"
              class="text-neutral-500 transition-colors group-hover:text-neutral-300"
            />
          </div>
        </button>

        <button
          type="button"
          class="group flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-white/8 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 active:bg-white/12"
          onclick={() => (activeView = 'speed')}
        >
          <div class="flex items-center gap-2.5">
            <span
              class="flex size-7 shrink-0 items-center justify-center rounded-lg transition-colors {isCustomSpeed
                ? 'bg-sky-500/18 text-sky-400'
                : 'bg-white/7 text-neutral-300 group-hover:bg-white/12 group-hover:text-white'}"
            >
              <Icon icon={mdiSpeedometer} size="16" />
            </span>
            <span class="text-[13px] font-medium text-neutral-100">Playback speed</span>
          </div>
          <div class="flex items-center gap-1 text-xs">
            <span class={isCustomSpeed ? 'font-semibold text-sky-400' : 'font-medium text-neutral-300'}>
              {speedLabel}
            </span>
            <Icon
              icon={mdiChevronRight}
              size="17"
              class="text-neutral-500 transition-colors group-hover:text-neutral-300"
            />
          </div>
        </button>

        <div class="mx-1.5 mt-0.5 mb-1 grid grid-cols-5 gap-1 rounded-xl bg-white/5 p-1">
          {#each quickSpeeds as preset (preset.rate)}
            {const isSelected = $derived(Math.abs(preset.rate - currentSpeed) < 0.01)}
            <button
              type="button"
              aria-pressed={isSelected}
              class="rounded-lg py-1 text-[11px] font-semibold tabular-nums transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 {isSelected
                ? 'bg-sky-500/25 text-sky-300 ring-1 ring-sky-400/35'
                : 'text-neutral-400 hover:bg-white/8 hover:text-neutral-100'}"
              onclick={() => onSelectSpeed(preset.rate)}
            >
              {preset.label}
            </button>
          {/each}
        </div>

        <div class="mx-2 my-1 border-t border-white/8"></div>

        {#if canLiveTranscode}
          <button
            type="button"
            role="switch"
            aria-checked={isLiveTranscoding}
            class="group flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-white/8 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 active:bg-white/12"
            onclick={onToggleLiveTranscoding}
          >
            <div class="flex items-center gap-2.5">
              <span
                class="flex size-7 shrink-0 items-center justify-center rounded-lg transition-colors {isLiveTranscoding
                  ? 'bg-sky-500/18 text-sky-400'
                  : 'bg-white/7 text-neutral-300 group-hover:bg-white/12 group-hover:text-white'}"
              >
                <Icon icon={mdiVideoWireless} size="16" />
              </span>
              <div class="flex flex-col leading-tight">
                <span class="text-[13px] font-medium text-neutral-100">Live Transcoding</span>
                <span class="mt-0.5 text-[11px] text-neutral-400">Adaptive HLS streaming</span>
              </div>
            </div>
            <div
              class="relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-all duration-200 ease-out {isLiveTranscoding
                ? 'bg-sky-500 shadow-[0_0_12px_rgba(14,165,233,0.4)]'
                : 'bg-white/16'}"
            >
              <span
                class="pointer-events-none inline-block size-4 transform rounded-full bg-white shadow-sm transition-transform duration-200 ease-out {isLiveTranscoding
                  ? 'translate-x-4'
                  : 'translate-x-0'}"
              ></span>
            </div>
          </button>
        {/if}

        <button
          type="button"
          role="switch"
          aria-checked={isLooping}
          class="group flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-white/8 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 active:bg-white/12"
          onclick={onToggleLoop}
        >
          <div class="flex items-center gap-2.5">
            <span
              class="flex size-7 shrink-0 items-center justify-center rounded-lg transition-colors {isLooping
                ? 'bg-sky-500/18 text-sky-400'
                : 'bg-white/7 text-neutral-300 group-hover:bg-white/12 group-hover:text-white'}"
            >
              <Icon icon={mdiRepeat} size="16" />
            </span>
            <span class="text-[13px] font-medium text-neutral-100">Loop video</span>
          </div>
          <div
            class="relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-all duration-200 ease-out {isLooping
              ? 'bg-sky-500 shadow-[0_0_12px_rgba(14,165,233,0.4)]'
              : 'bg-white/16'}"
          >
            <span
              class="pointer-events-none inline-block size-4 transform rounded-full bg-white shadow-sm transition-transform duration-200 ease-out {isLooping
                ? 'translate-x-4'
                : 'translate-x-0'}"
            ></span>
          </div>
        </button>

        <div class="mx-2 my-1 border-t border-white/8"></div>

        <button
          type="button"
          role="switch"
          aria-checked={showStatsForNerds}
          class="group flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-white/8 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 active:bg-white/12"
          onclick={onToggleStatsForNerds}
        >
          <div class="flex items-center gap-2.5">
            <span
              class="flex size-7 shrink-0 items-center justify-center rounded-lg transition-colors {showStatsForNerds
                ? 'bg-sky-500/18 text-sky-400'
                : 'bg-white/7 text-neutral-300 group-hover:bg-white/12 group-hover:text-white'}"
            >
              <Icon icon={mdiInformationOutline} size="16" />
            </span>
            <span class="text-[13px] font-medium text-neutral-100">Stats for nerds</span>
          </div>
          <div
            class="relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-all duration-200 ease-out {showStatsForNerds
              ? 'bg-sky-500 shadow-[0_0_12px_rgba(14,165,233,0.4)]'
              : 'bg-white/16'}"
          >
            <span
              class="pointer-events-none inline-block size-4 transform rounded-full bg-white shadow-sm transition-transform duration-200 ease-out {showStatsForNerds
                ? 'translate-x-4'
                : 'translate-x-0'}"
            ></span>
          </div>
        </button>
      </div>
    {:else if activeView === 'quality'}
      <div class="flex flex-col">
        <div class="flex items-center justify-between border-b border-white/8 p-2">
          <button
            type="button"
            class="flex items-center gap-1.5 rounded-lg px-1.5 py-1 text-xs font-semibold tracking-wide text-neutral-200 transition-colors hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70"
            onclick={() => (activeView = 'main')}
          >
            <Icon icon={mdiChevronLeft} size="18" class="text-neutral-400" />
            <span>Quality</span>
          </button>
          {#if activeHeaderTag}
            <span
              class="mr-1.5 rounded-md px-1.5 py-0.5 text-[10px] leading-none font-bold tracking-wider uppercase {activeHeaderTag.highlight
                ? 'bg-amber-400/15 text-amber-300 ring-1 ring-amber-400/30'
                : 'bg-white/8 text-neutral-300 ring-1 ring-white/10'}"
            >
              {activeHeaderTag.text}
            </span>
          {/if}
        </div>
        <div class="flex max-h-72 flex-col gap-0.5 overflow-y-auto p-1.5">
          {#each qualities as quality (quality.id)}
            {const isSelected = $derived(quality.id === activeQualityId)}
            {const isDisabled = $derived(Boolean(quality.disabled))}
            <button
              type="button"
              disabled={isDisabled}
              aria-disabled={isDisabled}
              class="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 {isDisabled
                ? 'cursor-not-allowed text-neutral-500 opacity-50'
                : isSelected
                  ? 'bg-sky-500/16 text-white ring-1 ring-sky-400/30 ring-inset'
                  : 'text-neutral-200 hover:bg-white/8 active:bg-white/12'}"
              onclick={() => {
                if (isDisabled) {
                  return;
                }
                onSelectQuality(quality);
                activeView = 'main';
              }}
            >
              <div class="flex min-w-0 flex-col leading-tight">
                <span class="truncate text-[13px] font-medium">{quality.label}</span>
                {#if quality.description}
                  <span class="mt-0.5 truncate text-[11px] text-neutral-400">{quality.description}</span>
                {/if}
              </div>
              <div class="flex shrink-0 items-center gap-1.5">
                {#if quality.resolutionLabel}
                  <span
                    class="rounded-md px-1.5 py-0.5 text-[10px] leading-none font-bold tracking-wider uppercase {getBadgeTone(
                      quality.resolutionLabel,
                    )}"
                  >
                    {quality.resolutionLabel}
                  </span>
                {/if}
                {#if isSelected}
                  <Icon icon={mdiCheck} size="17" class="text-sky-400" />
                {/if}
              </div>
            </button>
          {/each}
        </div>
      </div>
    {:else if activeView === 'speed'}
      <div class="flex flex-col">
        <div class="flex items-center justify-between border-b border-white/8 p-2">
          <button
            type="button"
            class="flex items-center gap-1.5 rounded-lg px-1.5 py-1 text-xs font-semibold tracking-wide text-neutral-200 transition-colors hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70"
            onclick={() => (activeView = 'main')}
          >
            <Icon icon={mdiChevronLeft} size="18" class="text-neutral-400" />
            <span>Playback speed</span>
          </button>
          {#if isCustomSpeed}
            <button
              type="button"
              class="mr-1 rounded-md px-2 py-0.5 text-[11px] font-semibold text-sky-400 transition-colors hover:bg-sky-500/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70"
              onclick={() => onSelectSpeed(1)}
            >
              Reset
            </button>
          {/if}
        </div>

        <div class="mx-2 mt-2 mb-1 flex flex-col gap-2 rounded-xl border border-white/8 bg-white/5 p-2.5">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-medium text-neutral-400">Fine-tune</span>
            <div class="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="Decrease playback speed"
                class="flex size-6 items-center justify-center rounded-md bg-white/10 text-xs font-bold text-neutral-100 transition-colors hover:bg-white/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 active:scale-95"
                onclick={() => handleCustomSpeedDelta(-0.05)}
              >
                -
              </button>
              <span class="w-12 text-center text-xs font-semibold text-sky-400 tabular-nums">
                {currentSpeed.toFixed(2)}x
              </span>
              <button
                type="button"
                aria-label="Increase playback speed"
                class="flex size-6 items-center justify-center rounded-md bg-white/10 text-xs font-bold text-neutral-100 transition-colors hover:bg-white/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 active:scale-95"
                onclick={() => handleCustomSpeedDelta(0.05)}
              >
                +
              </button>
            </div>
          </div>
          <input
            type="range"
            min="0.25"
            max="3"
            step="0.05"
            aria-label="Custom playback speed"
            value={currentSpeed}
            class="h-1 w-full cursor-pointer appearance-none rounded-full bg-white/15 accent-sky-400"
            oninput={(e) => onSelectSpeed(Number((e.currentTarget as HTMLInputElement).value))}
            onkeydown={(e) => {
              if (
                ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)
              ) {
                e.stopPropagation();
              }
            }}
          />
        </div>

        <div class="flex max-h-56 flex-col gap-0.5 overflow-y-auto p-1.5">
          {#each speeds as speed (speed.rate)}
            {const isSelected = $derived(Math.abs(speed.rate - currentSpeed) < 0.01)}
            <button
              type="button"
              class="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 {isSelected
                ? 'bg-sky-500/16 font-medium text-white ring-1 ring-sky-400/30 ring-inset'
                : 'text-neutral-200 hover:bg-white/8 active:bg-white/12'}"
              onclick={() => {
                onSelectSpeed(speed.rate);
                activeView = 'main';
              }}
            >
              <span class="text-[13px]">{speed.label}</span>
              {#if isSelected}
                <Icon icon={mdiCheck} size="17" class="text-sky-400" />
              {/if}
            </button>
          {/each}
        </div>
      </div>
    {/if}
  </div>
{/if}
