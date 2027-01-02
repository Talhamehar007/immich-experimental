<script lang="ts">
  import AssetCover from '#lib/components/sharedlinks-page/covers/AssetCover.svelte';
  import NoCover from '#lib/components/sharedlinks-page/covers/NoCover.svelte';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { sensitiveAssetsManager } from '#lib/managers/sensitive-assets-manager.svelte.ts';
  import { nsfwDisplaySettings } from '#lib/stores/preferences.store.ts';
  import { getAssetMediaUrl } from '#lib/utils.ts';
  import { type AlbumResponseDto } from '@immich/sdk';
  import { Icon } from '@immich/ui';
  import { mdiEyeOffOutline } from '@mdi/js';
  import { t } from 'svelte-i18n';

  interface Props {
    album: AlbumResponseDto;
    preload?: boolean;
    class?: string;
  }

  let { album, preload = false, class: className }: Props = $props();

  let alt = $derived(album.albumName || $t('unnamed_album'));
  let thumbnailUrl = $derived(
    album.albumThumbnailAssetId ? getAssetMediaUrl({ id: album.albumThumbnailAssetId }) : null,
  );
  let isSensitive = $derived(
    !authManager.isSharedLink &&
      $nsfwDisplaySettings.enabled &&
      sensitiveAssetsManager.isSensitive(album.albumThumbnailAssetId),
  );
  let blurClass = $derived.by(() => {
    if (!isSensitive) {
      return '';
    }
    switch ($nsfwDisplaySettings.intensity) {
      case 'subtle': {
        return 'blur-md brightness-90';
      }
      case 'medium': {
        return 'blur-lg brightness-80';
      }
      case 'strong': {
        return 'blur-xl brightness-75';
      }
    }
  });
</script>

{#if thumbnailUrl}
  <div class="relative overflow-hidden rounded-xl">
    <AssetCover {alt} class={`${className ?? ''} ${blurClass}`.trim()} src={thumbnailUrl} {preload} />
    {#if isSensitive}
      <div
        data-testid="sensitive-album-cover-overlay"
        class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25 backdrop-blur-md"
      >
        {#if $nsfwDisplaySettings.showBadge}
          <div class="flex items-center gap-1 rounded-full bg-black/55 px-2.5 py-1 text-white shadow-sm">
            <Icon icon={mdiEyeOffOutline} size="18" />
          </div>
        {/if}
      </div>
    {/if}
  </div>
{:else}
  <NoCover {alt} class={className} {preload} />
{/if}
