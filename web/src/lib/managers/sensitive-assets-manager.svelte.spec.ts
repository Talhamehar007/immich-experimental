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

  test('chunks bulk sensitivity requests into batches of 1000 and sums appliedCount', async ({ api }) => {
    const ids = Array.from({ length: 2500 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    const batchSizes: number[] = [];
    api.on({
      getSensitiveAssets: () => ({ json: { assetIds: [] } }),
      bulkSetAssetSensitivity: ({ body }) => {
        batchSizes.push(body.assetIds.length);
        return { json: { appliedCount: body.assetIds.length } };
      },
    });
    await authManager.load();

    const result = await sensitiveAssetsManager.setBulkSensitive(ids, true);
    expect(api.bulkSetAssetSensitivity).toHaveBeenCalledWith({
      body: { assetIds: ids.slice(0, 1000), isSensitive: true },
    });
    expect(api.bulkSetAssetSensitivity).toHaveBeenCalledWith({
      body: { assetIds: ids.slice(1000, 2000), isSensitive: true },
    });
    expect(api.bulkSetAssetSensitivity).toHaveBeenCalledWith({
      body: { assetIds: ids.slice(2000, 2500), isSensitive: true },
    });
    expect(batchSizes).toEqual([1000, 1000, 500]);
    expect(result.appliedCount).toBe(2500);
    expect(sensitiveAssetsManager.count).toBe(2500);
  });

  test('preserves already-committed chunks when a later bulk chunk fails', async ({ api }) => {
    const ids = Array.from({ length: 1500 }, (_, i) => `10000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    let call = 0;
    api.on({
      getSensitiveAssets: () => ({ json: { assetIds: [] } }),
      bulkSetAssetSensitivity: ({ body }) => {
        call += 1;
        if (call === 2) {
          return { status: 500, json: { message: 'chunk 2 failed' } };
        }
        return { json: { appliedCount: body.assetIds.length } };
      },
    });
    await authManager.load();

    await expect(sensitiveAssetsManager.setBulkSensitive(ids, true)).rejects.toThrow();
    expect(api.bulkSetAssetSensitivity).toHaveBeenCalledWith({
      body: { assetIds: ids.slice(0, 1000), isSensitive: true },
    });
    expect(api.bulkSetAssetSensitivity).toHaveBeenCalledWith({
      body: { assetIds: ids.slice(1000, 1500), isSensitive: true },
    });
    expect(sensitiveAssetsManager.isSensitive(ids[0])).toBe(true);
    expect(sensitiveAssetsManager.isSensitive(ids[999])).toBe(true);
    expect(sensitiveAssetsManager.isSensitive(ids[1000])).toBe(false);
    expect(sensitiveAssetsManager.isSensitive(ids[1499])).toBe(false);
    expect(sensitiveAssetsManager.count).toBe(1000);
  });

  test('queues a forced refresh when load(true) is called while a load is already in flight', async ({ api }) => {
    api.on({
      getSensitiveAssets: () => ({ json: { assetIds: [] } }),
    });
    await authManager.load();
    await sensitiveAssetsManager.load(true);

    let callCount = 0;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/smart-workflows/sensitive-assets')) {
        callCount += 1;
        if (callCount === 1) {
          await firstGate;
          return new Response(JSON.stringify({ assetIds: [asset1] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ assetIds: [asset1, asset2] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    try {
      const firstLoad = sensitiveAssetsManager.load(true);
      const forcedReload = sensitiveAssetsManager.load(true);

      releaseFirst();
      await Promise.all([firstLoad, forcedReload]);

      expect(callCount).toBe(2);
      expect(sensitiveAssetsManager.isSensitive(asset1)).toBe(true);
      expect(sensitiveAssetsManager.isSensitive(asset2)).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
