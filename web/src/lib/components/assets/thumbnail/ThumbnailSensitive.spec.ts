import Thumbnail from '#lib/components/assets/thumbnail/Thumbnail.svelte';
import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { sensitiveAssetsManager } from '#lib/managers/sensitive-assets-manager.svelte.ts';
import { toTimelineAsset } from '#lib/utils/timeline-util.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { afterEach, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';

afterEach(() => {
  sensitiveAssetsManager.reset();
});

test('blurs sensitive asset thumbnail and clears blur when unmarked', async ({ settle }) => {
  await authManager.load();
  const asset = toTimelineAsset(factory.asset());

  const screen = await render(Thumbnail, { asset });
  await settle();

  await expect.element(screen.getByTestId('sensitive-blur-overlay')).not.toBeInTheDocument();

  sensitiveAssetsManager.ids.add(asset.id);
  await settle();

  await expect.element(screen.getByTestId('sensitive-blur-overlay')).toBeVisible();

  sensitiveAssetsManager.ids.delete(asset.id);
  await settle();

  await expect.element(screen.getByTestId('sensitive-blur-overlay')).not.toBeInTheDocument();
});
