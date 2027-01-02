<script lang="ts">
  import { getRecentAlbumsQuery } from '#lib/queries/album.query.ts';
  import { createQuery } from '#lib/queries/client.ts';
  import { Route } from '#lib/route.ts';
  import { nsfwDisplaySettings } from '#lib/stores/preferences.store.ts';
  import { getAssetMediaUrl } from '#lib/utils.ts';
  import { getSensitiveBlurClass, shouldBlurSensitiveAsset } from '#lib/utils/sensitive-blur.ts';

  const query = createQuery(getRecentAlbumsQuery);
  const albums = $derived(query.data ?? []);
</script>

{#each albums as album (album.id)}
  {@const isBlurred = shouldBlurSensitiveAsset(album.albumThumbnailAssetId, $nsfwDisplaySettings)}
  <a
    href={Route.viewAlbum(album)}
    title={album.albumName}
    class="group flex w-full place-items-center justify-between gap-4 rounded-e-full py-3 ps-10 transition-[padding] delay-100 duration-100 hover:cursor-pointer hover:bg-subtle hover:text-immich-primary group-hover:sm:px-10 md:px-10 dark:text-immich-dark-fg dark:hover:bg-immich-dark-gray dark:hover:text-immich-dark-primary"
  >
    <div class="size-6 shrink-0 overflow-hidden rounded-sm">
      <div
        class={[
          'size-6 rounded-sm bg-gray-200 bg-cover dark:bg-gray-600',
          isBlurred && getSensitiveBlurClass($nsfwDisplaySettings.intensity, $nsfwDisplaySettings.revealOnHover),
        ]}
        style={album.albumThumbnailAssetId
          ? `background-image:url('${getAssetMediaUrl({ id: album.albumThumbnailAssetId })}')`
          : ''}
      ></div>
    </div>
    <div class="grow truncate text-sm font-medium">
      {album.albumName}
    </div>
  </a>
{/each}
