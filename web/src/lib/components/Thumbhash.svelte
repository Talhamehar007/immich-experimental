<script module lang="ts">
  import { decodeBase64 } from '#lib/utils.ts';
  import { thumbHashToRGBA } from 'thumbhash';

  const MAX_THUMBHASH_CACHE_ENTRIES = 500;
  const thumbhashCache: Record<string, { w: number; h: number; rgba: Uint8Array }> = Object.create(null);
  const thumbhashCacheKeys: string[] = [];

  function getDecodedThumbhash(hash: string) {
    let cached = thumbhashCache[hash];
    if (!cached) {
      cached = thumbHashToRGBA(decodeBase64(hash));
      if (thumbhashCacheKeys.length >= MAX_THUMBHASH_CACHE_ENTRIES) {
        const firstKey = thumbhashCacheKeys.shift();
        if (firstKey) {
          delete thumbhashCache[firstKey];
        }
      }
      thumbhashCache[hash] = cached;
      thumbhashCacheKeys.push(hash);
    }
    return cached;
  }
</script>

<script lang="ts">
  import { TUNABLES } from '#lib/utils/tunables.ts';
  import type { HTMLCanvasAttributes } from 'svelte/elements';
  import { fade } from 'svelte/transition';

  type Props = HTMLCanvasAttributes & {
    base64ThumbHash: string;
    fadeOut?: boolean;
  };

  const { base64ThumbHash, fadeOut = false, class: className, ...restProps }: Props = $props();

  const {
    IMAGE_THUMBNAIL: { THUMBHASH_FADE_DURATION },
  } = TUNABLES;

  function renderThumbhash(node: HTMLCanvasElement, hash: string) {
    const draw = (h: string) => {
      if (!h) {
        return;
      }
      try {
        const ctx = node.getContext('2d');
        if (!ctx) {
          return;
        }
        const { w, h: height, rgba } = getDecodedThumbhash(h);
        node.width = w;
        node.height = height;
        const pixels = ctx.createImageData(w, height);
        pixels.data.set(rgba);
        ctx.putImageData(pixels, 0, 0);
      } catch {
        // ignore invalid hash
      }
    };

    draw(hash);

    return {
      update(newHash: string) {
        draw(newHash);
      },
    };
  }
</script>

<canvas
  use:renderThumbhash={base64ThumbHash}
  class={className}
  out:fade={{ duration: fadeOut ? THUMBHASH_FADE_DURATION : 0 }}
  {...restProps}
></canvas>
