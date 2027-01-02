import { AssetMultiSelectManager } from '#lib/managers/asset-multi-select-manager.svelte.ts';
import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { queryClient } from '#lib/queries/client.ts';
import { factory } from '#test/unit/factories.ts';
import { AssetVisibility } from '@immich/sdk';

describe('AssetMultiSelectManager', () => {
  let sut: AssetMultiSelectManager;

  beforeEach(() => {
    sut = new AssetMultiSelectManager();
  });

  it('calculates derived values from selection', () => {
    sut.selectAsset(factory.timelineAsset({ isFavorite: true, visibility: AssetVisibility.Archive, isTrashed: true }));
    sut.selectAsset(
      factory.timelineAsset({ isFavorite: true, visibility: AssetVisibility.Timeline, isTrashed: false }),
    );

    expect(sut.selectionActive).toBe(true);
    expect(sut.isAllTrashed).toBe(false);
    expect(sut.isAllArchived).toBe(false);
    expect(sut.isAllFavorite).toBe(true);
  });

  it('updates isAllUserOwned when the active user changes', () => {
    const [user1, user2] = factory.many(2, () => factory.user());
    sut.selectAsset(factory.timelineAsset({ ownerId: user1.id }));

    const cleanup = $effect.root(() => {
      expect(sut.isAllUserOwned).toBe(false);

      authManager.setUser(user1);
      authManager.setPreferences(factory.preferences());
      expect(sut.isAllUserOwned).toBe(true);

      authManager.setUser(user2);
      expect(sut.isAllUserOwned).toBe(false);
    });

    cleanup();
    queryClient.clear();
  });

  it('tracks large (>500) range selection candidates and clears them cleanly', () => {
    const assets = Array.from({ length: 1200 }, (_, i) =>
      factory.timelineAsset({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}` }),
    );
    sut.setAssetSelectionCandidates(assets);

    expect(sut.candidates).toHaveLength(1200);
    expect(sut.hasSelectionCandidate(assets[0].id)).toBe(true);
    expect(sut.hasSelectionCandidate(assets[1199].id)).toBe(true);
    expect(sut.hasSelectionCandidate('non-existent')).toBe(false);

    sut.clearCandidates();
    expect(sut.candidates).toHaveLength(0);
    expect(sut.hasSelectionCandidate(assets[0].id)).toBe(false);
  });
});
