<script lang="ts">
  import Thumbhash from '#lib/components/Thumbhash.svelte';
  import { ProjectionType } from '#lib/constants.ts';
  import { assetMultiSelectManager } from '#lib/managers/asset-multi-select-manager.svelte.ts';
  import { assetViewerManager } from '#lib/managers/asset-viewer-manager.svelte.ts';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { sensitiveAssetsManager } from '#lib/managers/sensitive-assets-manager.svelte.ts';
  import type { TimelineAsset } from '#lib/managers/timeline-manager/types.ts';
  import { handleToggleSensitiveAsset } from '#lib/services/asset.service.ts';
  import { mediaQueryManager } from '#lib/stores/media-query-manager.svelte.ts';
  import { locale, nsfwDisplaySettings, playVideoThumbnailOnHover } from '#lib/stores/preferences.store.ts';
  import { getAssetMediaUrl, getAssetPlaybackUrl } from '#lib/utils.ts';
  import { moveFocus } from '#lib/utils/focus-util.ts';
  import { currentUrlReplaceAssetId } from '#lib/utils/navigation.ts';
  import { getAltText } from '#lib/utils/thumbnail-util.ts';
  import { AssetMediaSize, AssetVisibility, type UserResponseDto } from '@immich/sdk';
  import { Icon } from '@immich/ui';
  import {
    mdiArchiveArrowDownOutline,
    mdiCameraBurst,
    mdiCheckCircle,
    mdiEyeOffOutline,
    mdiFileGifBox,
    mdiHeart,
    mdiMagnifyPlusOutline,
    mdiMotionPauseOutline,
    mdiMotionPlayOutline,
    mdiRotate360,
  } from '@mdi/js';
  import { onDestroy } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import { fade } from 'svelte/transition';
  import ImageThumbnail from './ImageThumbnail.svelte';
  import VideoThumbnail from './VideoThumbnail.svelte';

  interface Props {
    asset: TimelineAsset;
    groupIndex?: number;
    thumbnailSize?: number;
    thumbnailWidth?: number;
    thumbnailHeight?: number;
    selected?: boolean;
    selectionCandidate?: boolean;
    highlighted?: boolean;
    disabled?: boolean;
    disableLinkMouseOver?: boolean;
    readonly?: boolean;
    showArchiveIcon?: boolean;
    showStackedIcon?: boolean;
    imageClass?: ClassValue;
    brokenAssetClass?: ClassValue;
    albumUsers?: UserResponseDto[];
    onClick?: (asset: TimelineAsset) => void;
    onPreview?: (asset: TimelineAsset) => void;
    onSelect?: (asset: TimelineAsset) => void;
    onMouseEvent?: (event: { isMouseOver: boolean; selectedGroupIndex: number }) => void;
  }

  let {
    asset = $bindable(),
    groupIndex = 0,
    thumbnailSize = undefined,
    thumbnailWidth = undefined,
    thumbnailHeight = undefined,
    selected = false,
    selectionCandidate = false,
    highlighted = false,
    disabled = false,
    disableLinkMouseOver = false,
    readonly = false,
    showArchiveIcon = false,
    showStackedIcon = true,
    albumUsers = [],
    onClick = undefined,
    onPreview = undefined,
    onSelect = undefined,
    onMouseEvent = undefined,
    imageClass = '',
    brokenAssetClass = '',
  }: Props = $props();

  let usingMobileDevice = $derived(mediaQueryManager.pointerCoarse);
  let element: HTMLElement | undefined = $state();
  let mouseOver = $state(false);
  let loaded = $state(false);
  let thumbError = $state(false);
  let previousAssetKey: string | undefined;

  $effect.pre(() => {
    const assetKey = `${asset.id}:${asset.thumbhash ?? ''}`;
    if (previousAssetKey !== undefined && assetKey !== previousAssetKey) {
      loaded = false;
      thumbError = false;
    }
    previousAssetKey = assetKey;
  });

  let width = $derived(thumbnailSize || thumbnailWidth || 235);
  let height = $derived(thumbnailSize || thumbnailHeight || 235);
  let isMarkedSensitive = $derived(!authManager.isSharedLink && sensitiveAssetsManager.isSensitive(asset.id));
  let isSensitive = $derived(
    isMarkedSensitive && $nsfwDisplaySettings.enabled && !($nsfwDisplaySettings.revealOnHover && mouseOver),
  );
  let sensitiveBlurClass = $derived.by(() => {
    if (!isSensitive) {
      return '';
    }
    switch ($nsfwDisplaySettings.intensity) {
      case 'subtle': {
        return 'scale-105 blur-md brightness-90 transition-all duration-200';
      }
      case 'medium': {
        return 'scale-108 blur-lg brightness-80 transition-all duration-200';
      }
      case 'strong': {
        return 'scale-110 blur-xl brightness-75 transition-all duration-200';
      }
    }
  });
  let sensitiveOverlayBlurClass = $derived.by(() => {
    switch ($nsfwDisplaySettings.intensity) {
      case 'subtle': {
        return 'bg-black/10 backdrop-blur-xs';
      }
      case 'medium': {
        return 'bg-black/20 backdrop-blur-sm';
      }
      case 'strong': {
        return 'bg-black/25 backdrop-blur-md';
      }
    }
  });

  let assetOwner = $derived(albumUsers?.find((user) => user.id === asset.ownerId) ?? null);

  const onIconClickedHandler = (e?: MouseEvent) => {
    e?.stopPropagation();
    e?.preventDefault();
    if (!disabled) {
      onSelect?.($state.snapshot(asset));
    }
  };

  const callClickHandlers = () => {
    if (selected) {
      onIconClickedHandler();
      return;
    }
    onClick?.($state.snapshot(asset));
  };

  const handleClick = (e: MouseEvent) => {
    if (e.ctrlKey || e.metaKey) {
      window.open(currentUrlReplaceAssetId(asset.id), '_blank');
      return;
    }

    e.stopPropagation();
    e.preventDefault();
    callClickHandlers();
  };

  const onMouseEnter = () => {
    if (usingMobileDevice) {
      return;
    }
    mouseOver = true;
    onMouseEvent?.({ isMouseOver: true, selectedGroupIndex: groupIndex });
  };

  const onMouseLeave = () => {
    mouseOver = false;
    onMouseEvent?.({ isMouseOver: false, selectedGroupIndex: groupIndex });
  };

  let timer: ReturnType<typeof setTimeout> | null = null;
  let globalListenersAttached = false;

  const preventContextMenu = (evt: Event) => evt.preventDefault();
  const disposeables: (() => void)[] = [];

  const clearDisposeables = () => {
    for (const dispose of disposeables) {
      dispose();
    }
    disposeables.length = 0;
  };

  const detachGlobalLongPressListeners = () => {
    if (!globalListenersAttached) {
      return;
    }
    globalListenersAttached = false;
    document.removeEventListener('scroll', clearLongPressTimer, true);
    document.removeEventListener('wheel', clearLongPressTimer, true);
    document.removeEventListener('contextmenu', clearLongPressTimer, true);
    document.removeEventListener('pointermove', moveHandler, true);
    removeEventListener('pointerup', clearLongPressTimer, true);
    removeEventListener('pointercancel', clearLongPressTimer, true);
  };

  const attachGlobalLongPressListeners = () => {
    if (globalListenersAttached) {
      return;
    }
    globalListenersAttached = true;
    document.addEventListener('scroll', clearLongPressTimer, { capture: true, passive: true });
    document.addEventListener('wheel', clearLongPressTimer, { capture: true, passive: true });
    document.addEventListener('contextmenu', clearLongPressTimer, { capture: true, passive: true });
    document.addEventListener('pointermove', moveHandler, { capture: true, passive: true });
    addEventListener('pointerup', clearLongPressTimer, { capture: true, passive: true });
    addEventListener('pointercancel', clearLongPressTimer, { capture: true, passive: true });
  };

  const clearLongPressTimer = () => {
    detachGlobalLongPressListeners();
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const cleanupLongPress = () => {
    clearLongPressTimer();
    clearDisposeables();
  };

  let startX: number = 0;
  let startY: number = 0;

  function longPress({ onLongPress }: { onLongPress: () => void }) {
    return (element: HTMLElement) => {
      let didPress = false;
      const start = (evt: PointerEvent) => {
        cleanupLongPress();
        startX = evt.clientX;
        startY = evt.clientY;
        didPress = false;
        attachGlobalLongPressListeners();
        timer = setTimeout(() => {
          timer = null;
          detachGlobalLongPressListeners();
          onLongPress();
          element.addEventListener('contextmenu', preventContextMenu, { once: true });
          disposeables.push(() => element.removeEventListener('contextmenu', preventContextMenu));
          didPress = true;
        }, 350);
      };
      const click = (e: MouseEvent) => {
        if (!didPress) {
          return;
        }
        e.stopPropagation();
        e.preventDefault();
      };
      element.addEventListener('click', click);
      element.addEventListener('pointerdown', start, { capture: true });
      element.addEventListener('pointerup', clearLongPressTimer, { capture: true, passive: true });
      element.addEventListener('pointercancel', clearLongPressTimer, { capture: true, passive: true });
      return () => {
        cleanupLongPress();
        element.removeEventListener('click', click);
        element.removeEventListener('pointerdown', start, true);
        element.removeEventListener('pointerup', clearLongPressTimer, true);
        element.removeEventListener('pointercancel', clearLongPressTimer, true);
      };
    };
  }
  function moveHandler(e: PointerEvent) {
    if (Math.abs(startX - e.clientX) >= 10 || Math.abs(startY - e.clientY) >= 10) {
      clearLongPressTimer();
    }
  }
  onDestroy(cleanupLongPress);
  const backgroundColorClass = $derived.by(() => {
    if (loaded && !selected) {
      return 'bg-transparent';
    }
    if (disabled) {
      return 'bg-gray-300';
    }
    return 'dark:bg-neutral-700 bg-neutral-200';
  });
</script>

<div
  class={[
    'group flex overflow-hidden focus-visible:outline-none',
    backgroundColorClass,
    { 'rounded-xl': selected },
    disabled ? 'cursor-not-allowed' : 'cursor-pointer',
  ]}
  style:width="{width}px"
  style:height="{height}px"
  onmouseenter={onMouseEnter}
  onmouseleave={onMouseLeave}
  {@attach longPress({ onLongPress: () => onSelect?.($state.snapshot(asset)) })}
  onkeydown={(evt) => {
    if (evt.key === 'Enter') {
      callClickHandlers();
    } else if (evt.key === 'x') {
      onSelect?.(asset);
    } else if (
      evt.key.toLowerCase() === 'b' &&
      !evt.ctrlKey &&
      !evt.metaKey &&
      !evt.altKey &&
      !evt.shiftKey &&
      !assetMultiSelectManager.selectionActive &&
      !assetViewerManager.isViewing &&
      authManager.authenticated &&
      !authManager.isSharedLink &&
      asset.ownerId === authManager.user.id
    ) {
      evt.preventDefault();
      void handleToggleSensitiveAsset(asset);
    }
    if (document.activeElement === element && evt.key === 'Escape') {
      moveFocus((element) => element.dataset.thumbnailFocusContainer === undefined, 'next');
    }
  }}
  onclick={handleClick}
  bind:this={element}
  data-asset={asset.id}
  data-thumbnail-focus-container
  data-selected={selected || undefined}
  data-highlighted={highlighted || undefined}
  data-readonly={readonly || undefined}
  data-disabled={disabled || undefined}
  tabindex={0}
  role="link"
>
  <div class="group absolute inset-y-0" style:width="inherit" style:height="inherit">
    <div class={['absolute size-full bg-transparent transition-transform select-none', { 'scale-[0.85]': selected }]}>
      <ImageThumbnail
        class={['absolute group-focus-visible:rounded-lg', sensitiveBlurClass, imageClass]}
        brokenAssetClass={['z-1 absolute group-focus-visible:rounded-lg', brokenAssetClass]}
        url={getAssetMediaUrl({ id: asset.id, size: AssetMediaSize.Thumbnail, cacheKey: asset.thumbhash })}
        altText={$getAltText(asset)}
        widthStyle="{width}px"
        heightStyle="{height}px"
        curve={selected}
        onComplete={(errored) => {
          loaded = true;
          thumbError = errored;
        }}
      />
      {#if asset.isVideo}
        <div class="pointer-events-none absolute size-full group-focus-visible:rounded-lg">
          <VideoThumbnail
            class={['group-focus-visible:rounded-lg', sensitiveBlurClass]}
            url={getAssetPlaybackUrl({ id: asset.id, cacheKey: asset.thumbhash })}
            enablePlayback={mouseOver && $playVideoThumbnailOnHover && !isSensitive}
            curve={selected}
            durationInSeconds={asset.duration ? asset.duration / 1000 : 0}
            playbackOnIconHover={!$playVideoThumbnailOnHover && !isSensitive}
          />
        </div>
      {:else if asset.isImage && asset.livePhotoVideoId}
        <div class="pointer-events-none absolute size-full group-focus-visible:rounded-lg">
          <VideoThumbnail
            class={['group-focus-visible:rounded-lg', sensitiveBlurClass]}
            url={getAssetPlaybackUrl({ id: asset.livePhotoVideoId, cacheKey: asset.thumbhash })}
            enablePlayback={mouseOver && $playVideoThumbnailOnHover && !isSensitive}
            pauseIcon={mdiMotionPauseOutline}
            playIcon={mdiMotionPlayOutline}
            showTime={false}
            curve={selected}
            playbackOnIconHover={!$playVideoThumbnailOnHover && !isSensitive}
          />
        </div>
      {:else if asset.isImage && asset.duration && mouseOver && !isSensitive}
        <!-- GIF -->
        <div class="pointer-events-none absolute size-full">
          <ImageThumbnail
            class={imageClass}
            {brokenAssetClass}
            url={getAssetMediaUrl({ id: asset.id, size: 'original', cacheKey: asset.thumbhash })}
            altText={$getAltText(asset)}
            widthStyle="{width}px"
            heightStyle="{height}px"
            curve={selected}
          />
        </div>
      {/if}

      {#if (!loaded || thumbError) && asset.thumbhash}
        <Thumbhash
          base64ThumbHash={asset.thumbhash}
          data-testid="thumbhash"
          class={[
            'absolute top-0 object-cover group-focus-visible:rounded-lg',
            { 'rounded-xl': selected },
            sensitiveBlurClass,
          ]}
          style="width: {width}px; height: {height}px"
          draggable="false"
          fadeOut
        />
      {/if}

      {#if isSensitive}
        <div
          data-testid="sensitive-blur-overlay"
          class={[
            'pointer-events-none absolute inset-0 z-1 flex items-center justify-center',
            sensitiveOverlayBlurClass,
          ]}
        >
          {#if $nsfwDisplaySettings.showBadge}
            <div class="flex items-center gap-1 rounded-full bg-black/55 px-2.5 py-1 text-white shadow-sm">
              <Icon icon={mdiEyeOffOutline} size="16" />
            </div>
          {/if}
        </div>
      {/if}

      <!-- icon overlay -->
      <div class="absolute inset-0 z-2">
        <!-- Gradient overlay on hover -->
        {#if !usingMobileDevice && !disabled && !asset.isVideo}
          <div
            class={[
              'absolute size-full bg-linear-to-b from-black/25 via-[transparent_25%] opacity-0 transition-opacity group-hover:opacity-100',
              { 'rounded-xl group-focus-visible:rounded-lg': selected },
            ]}
          ></div>
        {/if}

        <!-- Favorite asset star -->
        {#if !authManager.isSharedLink && asset.isFavorite}
          <div class="absolute inset-s-2 bottom-2 z-2">
            <Icon data-testid="favorite-icon" icon={mdiHeart} size="24" class="text-white" />
          </div>
        {/if}

        {#if !!assetOwner}
          <div class="absolute inset-e-2 bottom-1 z-2 max-w-[50%]">
            <p class="text-white-shadow max-w-full truncate p-1 text-xs font-medium text-white">
              {assetOwner.name}
            </p>
          </div>
        {/if}

        {#if !authManager.isSharedLink && showArchiveIcon && asset.visibility === AssetVisibility.Archive}
          <div class={['absolute inset-s-2 z-2', asset.isFavorite ? 'bottom-10' : 'bottom-2']}>
            <Icon data-testid="archive-icon" icon={mdiArchiveArrowDownOutline} size="24" class="text-white" />
          </div>
        {/if}

        {#if asset.isImage && asset.projectionType === ProjectionType.EQUIRECTANGULAR}
          <div class="absolute inset-e-0 top-0 z-2 flex place-items-center gap-1 text-xs font-medium text-white">
            <span class="pe-2 pt-2">
              <Icon icon={mdiRotate360} size="24" />
            </span>
          </div>
        {/if}

        {#if asset.isImage && asset.duration}
          <div class="absolute inset-e-0 top-0 z-2 flex place-items-center gap-1 text-xs font-medium text-white">
            <span class="pe-2 pt-2">
              <Icon icon={mouseOver ? mdiMotionPauseOutline : mdiFileGifBox} size="24" />
            </span>
          </div>
        {/if}

        <!-- Stacked asset -->
        {#if asset.stack && showStackedIcon}
          <div
            data-testid="stack-icon"
            class={[
              'absolute z-2 flex place-items-center gap-1 pe-2 pt-2 text-xs font-medium text-white',
              asset.isImage && !asset.livePhotoVideoId ? 'inset-e-0 top-0' : 'inset-e-1 top-7',
            ]}
          >
            <p>{asset.stack.assetCount.toLocaleString($locale)}</p>
            <Icon icon={mdiCameraBurst} size="24" />
          </div>
        {/if}
      </div>

      <!-- lazy show the url on mouse over-->
      {#if !usingMobileDevice && mouseOver && !disableLinkMouseOver}
        <a
          class="absolute inset-y-0 z-2 w-full"
          style:cursor="unset"
          href={currentUrlReplaceAssetId(asset.id)}
          onclick={(evt) => evt.preventDefault()}
          tabindex={-1}
          aria-label="Thumbnail URL"
        >
        </a>
      {/if}
    </div>

    {#if selectionCandidate}
      <div
        data-testid="selection-candidate"
        class={['absolute top-0 z-2 size-full bg-immich-primary opacity-40', { 'rounded-xl': selected }]}
        in:fade={{ duration: 100 }}
        out:fade={{ duration: 100 }}
      ></div>
    {/if}

    <!-- Select asset button  -->
    {#if !readonly && (mouseOver || selected || selectionCandidate)}
      <button
        type="button"
        onclick={onIconClickedHandler}
        class={['group/select absolute z-2 p-2 focus:outline-none', { 'cursor-not-allowed': disabled }]}
        role="checkbox"
        tabindex={-1}
        aria-checked={selected}
        {disabled}
      >
        {#if disabled}
          <Icon icon={mdiCheckCircle} size="24" class="text-zinc-800" />
        {:else if selected}
          <div class="rounded-full bg-[#D9DCEF] dark:bg-[#232932]">
            <Icon icon={mdiCheckCircle} size="24" class="text-primary" />
          </div>
        {:else}
          <Icon icon={mdiCheckCircle} size="24" class="text-white/80 group-hover/select:text-white" />
        {/if}
      </button>
    {/if}

    <!-- Preview asset button (visible on hover when any asset is selected) -->
    {#if mouseOver && onPreview}
      <button
        type="button"
        onclick={(e) => {
          e.stopPropagation();
          e.preventDefault();
          onPreview?.($state.snapshot(asset));
        }}
        class="absolute inset-e-1 bottom-1 z-2 rounded-full bg-black/25 p-1.5 transition-colors hover:bg-black/50 focus:outline-none"
        in:fade={{ duration: 100 }}
        tabindex={-1}
        aria-label="Preview asset"
      >
        <Icon icon={mdiMagnifyPlusOutline} size="20" class="text-white" />
      </button>
    {/if}

    {#if highlighted}
      <div
        class={['lumina-timeline-highlight pointer-events-none absolute inset-0 z-20', { 'rounded-xl': selected }]}
        data-testid="timeline-asset-highlight"
        aria-hidden="true"
      ></div>
    {/if}

    <div
      class={[
        'pointer-events-none absolute z-1 size-full outline-immich-primary group-focus-visible:outline-4 group-focus-visible:-outline-offset-4 dark:outline-immich-dark-primary',
        { 'rounded-xl': selected },
      ]}
      data-outline
    ></div>
  </div>
</div>

<style>
  .lumina-timeline-highlight {
    border: 4px solid #facc15;
    box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.45);
    animation: lumina-timeline-border-blink 0.5s ease-in-out 8;
  }

  @keyframes lumina-timeline-border-blink {
    0%,
    100% {
      opacity: 0;
    }
    50% {
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .lumina-timeline-highlight {
      animation: none;
      opacity: 1;
    }
  }
</style>
