import { assetMultiSelectManager } from '#lib/managers/asset-multi-select-manager.svelte.ts';
import { assetViewerManager } from '#lib/managers/asset-viewer-manager.svelte.ts';
import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { sensitiveAssetsManager } from '#lib/managers/sensitive-assets-manager.svelte.ts';
import { getAssetActions, getAssetBulkActions } from '#lib/services/asset.service.ts';
import { isEnabled } from '#lib/utils.ts';
import { toTimelineAsset } from '#lib/utils/timeline-util.ts';
import { factory } from '#test/common/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { AssetJobName, AssetTypeEnum } from '@immich/sdk';
import type { MessageFormatter } from 'svelte-i18n';
import { afterEach, describe, expect } from 'vitest';

const $t = ((key: string) => key) as unknown as MessageFormatter;

describe('asset.service Lumina single and bulk actions', () => {
  afterEach(() => {
    assetViewerManager.showAssetViewer(false);
    assetMultiSelectManager.clear();
    sensitiveAssetsManager.reset();
  });

  test('exposes sensitive blur and trickplay/OCR/smart-search jobs for single asset', async ({ api }) => {
    await authManager.load();
    const userId = authManager.user.id;
    const videoAsset = factory.asset({ ownerId: userId, type: AssetTypeEnum.Video });
    const imageAsset = factory.asset({ ownerId: userId, type: AssetTypeEnum.Image });

    const videoActions = getAssetActions($t, videoAsset);
    expect(isEnabled(videoActions.MarkSensitive)).toBe(true);
    expect(isEnabled(videoActions.UnmarkSensitive)).toBe(false);
    expect(isEnabled(videoActions.RegenerateTrickplayJob)).toBe(true);
    expect(isEnabled(videoActions.RefreshOcrJob)).toBe(true);
    expect(isEnabled(videoActions.RefreshSmartSearchJob)).toBe(true);

    await videoActions.MarkSensitive.onAction?.({ event: new Event('click'), action: videoActions.MarkSensitive });
    expect(api.setAssetSensitivity).toHaveBeenCalledWith({
      params: { id: videoAsset.id },
      body: { isSensitive: true },
    });
    expect(isEnabled(videoActions.MarkSensitive)).toBe(false);
    expect(isEnabled(videoActions.UnmarkSensitive)).toBe(true);

    await videoActions.RegenerateTrickplayJob.onAction?.({
      event: new Event('click'),
      action: videoActions.RegenerateTrickplayJob,
    });
    expect(api.runAssetJobs).toHaveBeenCalledWith({
      body: { name: AssetJobName.RegenerateTrickplay, assetIds: [videoAsset.id] },
    });

    const imageActions = getAssetActions($t, imageAsset);
    expect(isEnabled(imageActions.RegenerateTrickplayJob)).toBe(false);
    expect(isEnabled(imageActions.RefreshOcrJob)).toBe(true);
    expect(isEnabled(imageActions.RefreshSmartSearchJob)).toBe(true);
  });

  test('exposes bulk sensitive blur and filters video IDs for bulk trickplay job', async ({ api }) => {
    await authManager.load();
    const userId = authManager.user.id;
    const imageAsset = toTimelineAsset(factory.asset({ ownerId: userId, type: AssetTypeEnum.Image }));
    const videoAsset = toTimelineAsset(factory.asset({ ownerId: userId, type: AssetTypeEnum.Video }));

    assetMultiSelectManager.selectAssets([imageAsset, videoAsset]);
    const bulkActions = getAssetBulkActions($t);

    expect(isEnabled(bulkActions.MarkSensitive)).toBe(true);
    expect(isEnabled(bulkActions.UnmarkSensitive)).toBe(false);
    expect(isEnabled(bulkActions.RefreshFacesJob)).toBe(true);
    expect(isEnabled(bulkActions.RefreshOcrJob)).toBe(true);
    expect(isEnabled(bulkActions.RefreshSmartSearchJob)).toBe(true);
    expect(isEnabled(bulkActions.RegenerateTrickplayJob)).toBe(true);

    await bulkActions.RegenerateTrickplayJob.onAction?.({
      event: new Event('click'),
      action: bulkActions.RegenerateTrickplayJob,
    });
    expect(api.runAssetJobs).toHaveBeenCalledWith({
      body: { name: AssetJobName.RegenerateTrickplay, assetIds: [videoAsset.id] },
    });

    assetMultiSelectManager.selectAssets([imageAsset, videoAsset]);
    const bulkActionsAfterReselect = getAssetBulkActions($t);
    await bulkActionsAfterReselect.MarkSensitive.onAction?.({
      event: new Event('click'),
      action: bulkActionsAfterReselect.MarkSensitive,
    });
    expect(api.bulkSetAssetSensitivity).toHaveBeenCalledWith({
      body: { assetIds: [imageAsset.id, videoAsset.id], isSensitive: true },
    });
    expect(sensitiveAssetsManager.isSensitive(imageAsset.id)).toBe(true);
    expect(sensitiveAssetsManager.isSensitive(videoAsset.id)).toBe(true);
  });

  test('binds "b" shortcut for both single and bulk sensitive actions and works on >500 mixed-owner selections', async ({
    api,
  }) => {
    const batchSizes: number[] = [];
    api.on({
      getSensitiveAssets: () => ({ json: { assetIds: [] } }),
      bulkSetAssetSensitivity: ({ body }) => {
        batchSizes.push(body.assetIds.length);
        return { json: { appliedCount: body.assetIds.length } };
      },
    });
    await authManager.load();
    const userId = authManager.user.id;
    const singleAsset = factory.asset({ ownerId: userId, type: AssetTypeEnum.Image });
    const singleActions = getAssetActions($t, singleAsset);

    expect(singleActions.MarkSensitive.shortcuts).toEqual([{ key: 'b' }]);
    expect(singleActions.UnmarkSensitive.shortcuts).toEqual([{ key: 'b' }]);

    const ownedAssets = Array.from({ length: 1200 }, (_, i) =>
      toTimelineAsset(
        factory.asset({
          id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
          ownerId: userId,
          type: AssetTypeEnum.Image,
        }),
      ),
    );
    const partnerAsset = toTimelineAsset(
      factory.asset({
        id: '99999999-9999-4999-8999-999999999999',
        ownerId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        type: AssetTypeEnum.Image,
      }),
    );

    assetMultiSelectManager.selectAssets([...ownedAssets, partnerAsset]);
    expect(assetMultiSelectManager.isAllUserOwned).toBe(false);

    const bulkActions = getAssetBulkActions($t);
    expect(bulkActions.MarkSensitive.shortcuts).toEqual([{ key: 'b' }]);
    expect(bulkActions.UnmarkSensitive.shortcuts).toEqual([{ key: 'b' }]);
    expect(isEnabled(bulkActions.MarkSensitive)).toBe(true);
    expect(isEnabled(bulkActions.UnmarkSensitive)).toBe(false);

    // While AssetViewer is open over a selection, bulk 'b' must stay disabled to avoid double-triggering
    assetViewerManager.showAssetViewer(true);
    expect(isEnabled(bulkActions.MarkSensitive)).toBe(false);
    assetViewerManager.showAssetViewer(false);

    await bulkActions.MarkSensitive.onAction?.({
      event: new KeyboardEvent('keydown', { key: 'b' }),
      action: bulkActions.MarkSensitive,
    });
    const ownedIds = ownedAssets.map(({ id }) => id);
    expect(api.bulkSetAssetSensitivity).toHaveBeenCalledWith({
      body: { assetIds: ownedIds.slice(0, 1000), isSensitive: true },
    });
    expect(api.bulkSetAssetSensitivity).toHaveBeenCalledWith({
      body: { assetIds: ownedIds.slice(1000, 1200), isSensitive: true },
    });
    expect(batchSizes).toEqual([1000, 200]);
    expect(sensitiveAssetsManager.count).toBe(1200);
    expect(sensitiveAssetsManager.isSensitive(partnerAsset.id)).toBe(false);

    // Re-selecting all blurred assets flips MarkSensitive off and UnmarkSensitive on for the same 'b' shortcut
    assetMultiSelectManager.selectAssets([...ownedAssets, partnerAsset]);
    const bulkActionsAfterBlur = getAssetBulkActions($t);
    expect(isEnabled(bulkActionsAfterBlur.MarkSensitive)).toBe(false);
    expect(isEnabled(bulkActionsAfterBlur.UnmarkSensitive)).toBe(true);

    await bulkActionsAfterBlur.UnmarkSensitive.onAction?.({
      event: new KeyboardEvent('keydown', { key: 'b' }),
      action: bulkActionsAfterBlur.UnmarkSensitive,
    });
    expect(api.bulkSetAssetSensitivity).toHaveBeenCalledWith({
      body: { assetIds: ownedIds.slice(0, 1000), isSensitive: false },
    });
    expect(api.bulkSetAssetSensitivity).toHaveBeenCalledWith({
      body: { assetIds: ownedIds.slice(1000, 1200), isSensitive: false },
    });
    expect(sensitiveAssetsManager.count).toBe(0);
  });
});
