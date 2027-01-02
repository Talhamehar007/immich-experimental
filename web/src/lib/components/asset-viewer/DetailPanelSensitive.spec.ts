import DetailPanelSensitive from '#lib/components/asset-viewer/DetailPanelSensitive.svelte';
import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { sensitiveAssetsManager } from '#lib/managers/sensitive-assets-manager.svelte.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { afterEach, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';

afterEach(() => {
  sensitiveAssetsManager.reset();
});

test('renders Yes/No sensitive toggle switch and flips state with manual override', async ({ api, settle }) => {
  await authManager.load();
  const asset = factory.asset();

  const screen = await render(DetailPanelSensitive, { asset, isOwner: true });
  await settle();

  const toggle = screen.getByTestId('sensitive-toggle');

  await expect.element(toggle).toHaveAttribute('aria-checked', 'false');
  await expect.element(toggle).toHaveAttribute('data-state', 'no');

  await toggle.click();
  await settle();

  expect(api.setAssetSensitivity).toHaveBeenCalledWith({
    params: { id: asset.id },
    body: { isSensitive: true },
  });
  await expect.element(toggle).toHaveAttribute('aria-checked', 'true');
  await expect.element(toggle).toHaveAttribute('data-state', 'yes');
  expect(sensitiveAssetsManager.isSensitive(asset.id)).toBe(true);
});
