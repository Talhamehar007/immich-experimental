import AlbumCover from '#lib/components/album-page/AlbumCover.svelte';
import Thumbnail from '#lib/components/assets/thumbnail/Thumbnail.svelte';
import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { sensitiveAssetsManager } from '#lib/managers/sensitive-assets-manager.svelte.ts';
import { defaultNsfwDisplaySettings, nsfwDisplaySettings } from '#lib/stores/preferences.store.ts';
import { toTimelineAsset } from '#lib/utils/timeline-util.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { afterEach, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';

afterEach(() => {
  sensitiveAssetsManager.reset();
  nsfwDisplaySettings.set({ ...defaultNsfwDisplaySettings });
});

test('blurs sensitive asset thumbnail and respects master NSFW blur toggle', async ({ settle }) => {
  await authManager.load();
  const asset = toTimelineAsset(factory.asset());

  const screen = await render(Thumbnail, { asset });
  await settle();

  await expect.element(screen.getByTestId('sensitive-blur-overlay')).not.toBeInTheDocument();

  sensitiveAssetsManager.ids.add(asset.id);
  await settle();

  await expect.element(screen.getByTestId('sensitive-blur-overlay')).toBeVisible();

  nsfwDisplaySettings.set({ ...defaultNsfwDisplaySettings, enabled: false });
  await settle();

  await expect.element(screen.getByTestId('sensitive-blur-overlay')).not.toBeInTheDocument();

  nsfwDisplaySettings.set({ ...defaultNsfwDisplaySettings, enabled: true });
  await settle();

  await expect.element(screen.getByTestId('sensitive-blur-overlay')).toBeVisible();

  sensitiveAssetsManager.ids.delete(asset.id);
  await settle();

  await expect.element(screen.getByTestId('sensitive-blur-overlay')).not.toBeInTheDocument();
});

test('blurs album cover when album thumbnail asset is marked sensitive', async ({ settle }) => {
  await authManager.load();
  const asset = factory.asset();
  const album = factory.album({ albumName: 'NSFW - Auto Album', albumThumbnailAssetId: asset.id });

  const screen = await render(AlbumCover, { album });
  await settle();

  await expect.element(screen.getByTestId('sensitive-album-cover-overlay')).not.toBeInTheDocument();

  sensitiveAssetsManager.ids.add(asset.id);
  await settle();

  await expect.element(screen.getByTestId('sensitive-album-cover-overlay')).toBeVisible();
});
