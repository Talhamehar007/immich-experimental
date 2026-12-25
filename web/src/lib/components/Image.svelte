<script lang="ts">
  import { isFirefox } from '#lib/utils/asset-utils.ts';
  import { acquireImageUrl, cancelImageUrl } from '#lib/utils/sw-messaging.ts';
  import { onDestroy, untrack } from 'svelte';
  import type { HTMLImgAttributes } from 'svelte/elements';

  type Props = Omit<HTMLImgAttributes, 'onload' | 'onerror'> & {
    src: string | undefined;
    onStart?: () => void;
    onLoad?: () => void;
    onError?: (error: Error) => void;
    ref?: HTMLImageElement;
  };

  let { src, onStart, onLoad, onError, ref = $bindable(), ...rest }: Props = $props();

  let capturedSource: string | undefined = $state(src);
  let loaded = $state(false);
  let destroyed = false;
  let lastStartedSource: string | undefined;
  let acquiredSource: string | undefined;

  $effect.pre(() => {
    if (src !== capturedSource) {
      if (acquiredSource !== undefined) {
        cancelImageUrl(acquiredSource);
        acquiredSource = undefined;
      }
      capturedSource = src;
      loaded = false;
    }

    if (capturedSource !== undefined && acquiredSource !== capturedSource) {
      acquireImageUrl(capturedSource);
      acquiredSource = capturedSource;
    }

    if (capturedSource !== undefined && capturedSource !== lastStartedSource) {
      lastStartedSource = capturedSource;
      untrack(() => {
        onStart?.();
      });
    }
  });

  onDestroy(() => {
    destroyed = true;
    if (acquiredSource !== undefined) {
      cancelImageUrl(acquiredSource);
      acquiredSource = undefined;
    }
  });

  const completeLoad = () => {
    if (destroyed) {
      return;
    }
    loaded = true;
    onLoad?.();
  };

  const handleLoad = () => {
    if (destroyed || !src) {
      return;
    }

    if (isFirefox && ref) {
      ref.decode().then(completeLoad).catch(completeLoad);
      return;
    }

    completeLoad();
  };

  const handleError = () => {
    if (destroyed || !src) {
      return;
    }
    onError?.(new Error(`Failed to load image: ${src}`));
  };
</script>

{#if capturedSource}
  {#key capturedSource}
    <img
      bind:this={ref}
      src={capturedSource}
      {...rest}
      style:visibility={isFirefox && !loaded ? 'hidden' : undefined}
      onload={handleLoad}
      onerror={handleError}
    />
  {/key}
{/if}
