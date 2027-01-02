<script lang="ts">
  import AlbumCover from '#lib/components/album-page/AlbumCover.svelte';
  import AssetCover from '#lib/components/sharedlinks-page/covers/AssetCover.svelte';
  import NoCover from '#lib/components/sharedlinks-page/covers/NoCover.svelte';
  import { nsfwDisplaySettings } from '#lib/stores/preferences.store.ts';
  import { getAssetMediaUrl } from '#lib/utils.ts';
  import { getSensitiveBlurClass, shouldBlurSensitiveAsset } from '#lib/utils/sensitive-blur.ts';
  import type { SharedLinkResponseDto } from '@immich/sdk';
  import { t } from 'svelte-i18n';

  interface Props {
    sharedLink: SharedLinkResponseDto;
    preload?: boolean;
    class?: string;
  }

  let { sharedLink, preload = false, class: className = '' }: Props = $props();
  const isAssetBlurred = $derived(shouldBlurSensitiveAsset(sharedLink.assets[0]?.id, $nsfwDisplaySettings));
</script>

<div class="group relative size-22 shrink-0 overflow-hidden rounded-xl">
  {#if sharedLink?.album}
    <AlbumCover album={sharedLink.album} class={className} {preload} />
  {:else if sharedLink.assets[0]}
    <AssetCover
      alt={$t('individual_share')}
      class={[
        className,
        isAssetBlurred && getSensitiveBlurClass($nsfwDisplaySettings.intensity, $nsfwDisplaySettings.revealOnHover),
      ]
        .filter(Boolean)
        .join(' ')}
      {preload}
      src={getAssetMediaUrl({ id: sharedLink.assets[0].id })}
    />
  {:else}
    <NoCover alt={$t('unnamed_share')} class={className} {preload} />
  {/if}
</div>
