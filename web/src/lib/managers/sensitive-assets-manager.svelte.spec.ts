import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { sensitiveAssetsManager } from '#lib/managers/sensitive-assets-manager.svelte.ts';
import { test } from '#test/unit/fixtures.ts';
import { afterEach, describe, expect } from 'vitest';

const asset1 = '11111111-1111-4111-8111-111111111111';
const asset2 = '22222222-2222-4222-8222-222222222222';
const asset3 = '33333333-3333-4333-8333-333333333333';

describe('SensitiveAssetsManager', () => {
  afterEach(() => {
    sensitiveAssetsManager.reset();
  });

  test('loads sensitive asset IDs for authenticated users', async ({ api }) => {
    api.on({
      getSensitiveAssets: () => ({ json: { assetIds: [asset1, asset2] } }),
    });
    await authManager.load();

    await sensitiveAssetsManager.load(true);

    expect(sensitiveAssetsManager.isSensitive(asset1)).toBe(true);
    expect(sensitiveAssetsManager.isSensitive(asset2)).toBe(true);
    expect(sensitiveAssetsManager.isSensitive(asset3)).toBe(false);
    expect(sensitiveAssetsManager.count).toBe(2);
  });

  test('toggles sensitive state and reverts on API error', async ({ api }) => {
    await authManager.load();

    await sensitiveAssetsManager.toggle(asset1);
    expect(api.setAssetSensitivity).toHaveBeenCalledWith({
      params: { id: asset1 },
      body: { isSensitive: true },
    });
    expect(sensitiveAssetsManager.isSensitive(asset1)).toBe(true);

    api.on({
      setAssetSensitivity: () => ({ status: 500, json: { message: 'server error' } }),
    });
    await expect(sensitiveAssetsManager.toggle(asset1)).rejects.toThrow();
    expect(api.setAssetSensitivity).toHaveBeenCalledWith({
      params: { id: asset1 },
      body: { isSensitive: false },
    });
    expect(sensitiveAssetsManager.isSensitive(asset1)).toBe(true);
  });

  test('bulk sets sensitive state and reverts on API error', async ({ api }) => {
    await authManager.load();

    const response = await sensitiveAssetsManager.setBulkSensitive([asset1, asset2, asset1], true);
    expect(response.appliedCount).toBe(2);
    expect(api.bulkSetAssetSensitivity).toHaveBeenCalledWith({
      body: { assetIds: [asset1, asset2], isSensitive: true },
    });
    expect(sensitiveAssetsManager.isSensitive(asset1)).toBe(true);
    expect(sensitiveAssetsManager.isSensitive(asset2)).toBe(true);

    api.on({
      bulkSetAssetSensitivity: () => ({ status: 500, json: { message: 'server error' } }),
    });
    await expect(sensitiveAssetsManager.setBulkSensitive([asset1, asset3], false)).rejects.toThrow();
    expect(api.bulkSetAssetSensitivity).toHaveBeenCalledWith({
      body: { assetIds: [asset1, asset3], isSensitive: false },
    });
    expect(sensitiveAssetsManager.isSensitive(asset1)).toBe(true);
    expect(sensitiveAssetsManager.isSensitive(asset3)).toBe(false);
  });
});
