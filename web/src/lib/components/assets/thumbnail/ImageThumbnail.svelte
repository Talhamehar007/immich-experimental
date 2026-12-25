<script lang="ts">
  import Image from '#lib/components/Image.svelte';
  import BrokenAsset from '#lib/components/assets/BrokenAsset.svelte';
  import { Icon } from '@immich/ui';
  import { mdiEyeOffOutline } from '@mdi/js';
  import { onDestroy } from 'svelte';
  import type { ClassValue } from 'svelte/elements';

  const MAX_RETRIES = 2;
  const RETRY_DELAYS_MS = [400, 1200];

  interface Props {
    url: string;
    altText: string | null | undefined;
    title?: string | null;
    heightStyle?: string | undefined;
    widthStyle: string;
    curve?: boolean;
    shadow?: boolean;
    circle?: boolean;
    hidden?: boolean;
    border?: boolean;
    highlighted?: boolean;
    hiddenIconClass?: string;
    class?: ClassValue;
    brokenAssetClass?: ClassValue;
    preload?: boolean;
    onComplete?: ((errored: boolean) => void) | undefined;
  }

  let {
    url,
    altText,
    title = null,
    heightStyle = undefined,
    widthStyle,
    curve = false,
    shadow = false,
    circle = false,
    hidden = false,
    border = false,
    highlighted = false,
    hiddenIconClass = 'text-white',
    onComplete = undefined,
    class: imageClass = '',
    brokenAssetClass = '',
    preload = true,
  }: Props = $props();

  let loaded = $state(false);
  let errored = $state(false);
  let retryCount = $state(0);
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let previousUrl: string | undefined;

  const clearRetryTimer = () => {
    if (retryTimer !== undefined) {
      clearTimeout(retryTimer);
      retryTimer = undefined;
    }
  };

  $effect.pre(() => {
    if (previousUrl !== undefined && url !== previousUrl) {
      clearRetryTimer();
      loaded = false;
      errored = false;
      retryCount = 0;
    }
    previousUrl = url;
  });

  onDestroy(() => {
    clearRetryTimer();
  });

  const effectiveUrl = $derived.by(() => {
    if (retryCount === 0) {
      return url;
    }
    const separator = url.includes('?') ? '&' : '?';
    return `${url}${separator}r=${retryCount}`;
  });

  const setLoaded = () => {
    clearRetryTimer();
    loaded = true;
    errored = false;
    onComplete?.(false);
  };

  const setErrored = () => {
    if (retryCount < MAX_RETRIES) {
      const delay = RETRY_DELAYS_MS[retryCount] ?? 1200;
      clearRetryTimer();
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        retryCount += 1;
      }, delay);
      return;
    }
    errored = true;
    onComplete?.(true);
  };

  let sharedClasses = $derived([
    curve && 'rounded-xl',
    circle && 'rounded-full',
    shadow && 'shadow-lg',
    (circle || !heightStyle) && 'aspect-square',
    border && 'border-3 border-immich-dark-primary/80 hover:border-immich-primary',
    'transition-shadow duration-150',
    highlighted && 'ring-4 ring-immich-primary dark:ring-immich-dark-primary',
    hidden && 'grayscale-50 opacity-50',
  ]);

  let style = $derived(`width: ${widthStyle}; height: ${heightStyle ?? ''};`);
</script>

{#if errored}
  <BrokenAsset class={[sharedClasses, brokenAssetClass]} width={widthStyle} height={heightStyle} />
{:else}
  {#key `${url}:${retryCount}`}
    <Image
      src={effectiveUrl}
      onLoad={setLoaded}
      onError={setErrored}
      class={['bg-gray-300 object-cover dark:bg-gray-700', sharedClasses, imageClass]}
      {style}
      alt={loaded || errored ? altText : ''}
      draggable={false}
      title={title ?? undefined}
      loading={preload ? 'eager' : 'lazy'}
    />
  {/key}
{/if}

{#if hidden}
  <div class="absolute inset-s-1/2 top-1/2 translate-[-50%] transform">
    <!-- TODO fix `title` type -->
    <Icon title={title ?? undefined} icon={mdiEyeOffOutline} size="2em" class={hiddenIconClass} />
  </div>
{/if}
