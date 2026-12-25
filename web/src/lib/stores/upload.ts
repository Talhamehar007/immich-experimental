import { UploadState, type UploadAsset } from '#lib/types.ts';
import { derived, writable } from 'svelte/store';

const PROGRESS_THROTTLE_MS = 100;

function createUploadStore() {
  const uploadAssets = writable<Array<UploadAsset>>([]);
  const stats = writable<{ errors: number; duplicates: number; success: number; total: number }>({
    errors: 0,
    duplicates: 0,
    success: 0,
    total: 0,
  });
  const lastProgressUpdate = new Map<string, number>();

  const { subscribe } = uploadAssets;

  const isUploading = derived(uploadAssets, (items) => items.length > 0);
  const isDismissible = derived(uploadAssets, (items) =>
    items.some((item) => item.state === UploadState.ERROR || item.state === UploadState.DUPLICATED),
  );
  const remainingUploads = derived(
    uploadAssets,
    (values) => values.filter((a) => a.state === UploadState.PENDING || a.state === UploadState.STARTED).length,
  );

  const normalizePending = (asset: UploadAsset): UploadAsset => ({
    ...asset,
    speed: 0,
    state: UploadState.PENDING,
    progress: 0,
    eta: 0,
  });

  const addItems = (newAssets: UploadAsset[]) => {
    if (newAssets.length === 0) {
      return;
    }

    let addedCount = 0;
    uploadAssets.update(($assets) => {
      const indexById = new Map<string, number>();
      for (let i = 0; i < $assets.length; i++) {
        indexById.set($assets[i].id, i);
      }

      const next = [...$assets];
      for (const item of newAssets) {
        const normalized = normalizePending(item);
        const existingIndex = indexById.get(item.id);
        if (existingIndex === undefined) {
          indexById.set(item.id, next.length);
          next.push(normalized);
          addedCount++;
        } else {
          next[existingIndex] = normalized;
        }
      }

      return next;
    });

    if (addedCount > 0) {
      stats.update((current) => ({ ...current, total: current.total + addedCount }));
    }
  };

  const addItem = (newAsset: UploadAsset) => {
    addItems([newAsset]);
  };

  const updateProgress = (id: string, loaded: number, total: number) => {
    if (!Number.isFinite(total) || total <= 0) {
      return;
    }

    const now = Date.now();
    const isComplete = loaded >= total;
    const prevUpdate = lastProgressUpdate.get(id) ?? 0;
    if (!isComplete && now - prevUpdate < PROGRESS_THROTTLE_MS) {
      return;
    }
    lastProgressUpdate.set(id, now);

    const progress = Math.min(100, Math.max(0, Math.floor((loaded / total) * 100)));
    updateAssetMap(id, (v) => {
      const elapsedSeconds = v.startDate ? (now - v.startDate) / 1000 : 0;
      const instantSpeed = elapsedSeconds >= 0.05 ? loaded / elapsedSeconds : 0;
      const uploadSpeed =
        v.speed && v.speed > 0 && instantSpeed > 0 ? v.speed * 0.7 + instantSpeed * 0.3 : instantSpeed;
      const eta =
        isComplete || loaded >= total
          ? 0
          : uploadSpeed > 0
            ? Math.max(0, Math.ceil((total - loaded) / uploadSpeed))
            : 0;
      return {
        ...v,
        progress,
        speed: Number.isFinite(uploadSpeed) ? uploadSpeed : 0,
        eta: Number.isFinite(eta) ? eta : 0,
      };
    });
  };

  const markStarted = (id: string) => {
    lastProgressUpdate.delete(id);
    updateItem(id, {
      state: UploadState.STARTED,
      startDate: Date.now(),
      progress: 0,
      speed: 0,
      eta: 0,
    });
  };

  const updateAssetMap = (id: string, mapper: (assets: UploadAsset) => UploadAsset) => {
    uploadAssets.update((uploadingAssets) => {
      const index = uploadingAssets.findIndex((asset) => asset.id === id);
      if (index === -1) {
        return uploadingAssets;
      }
      const next = [...uploadingAssets];
      next[index] = mapper(uploadingAssets[index]);
      return next;
    });
  };

  const updateItem = (id: string, partialObject: Partial<UploadAsset>) => {
    updateAssetMap(id, (v) => ({ ...v, ...partialObject }));
  };

  const removeItem = (id: string) => {
    lastProgressUpdate.delete(id);
    uploadAssets.update((uploadingAsset) => {
      const assetToRemove = uploadingAsset.find((a) => a.id === id);
      if (assetToRemove) {
        stats.update((current) => {
          switch (assetToRemove.state) {
            case UploadState.DUPLICATED: {
              return { ...current, duplicates: Math.max(0, current.duplicates - 1) };
            }

            case UploadState.ERROR: {
              return { ...current, errors: Math.max(0, current.errors - 1) };
            }

            case UploadState.DONE: {
              return current;
            }

            case UploadState.PENDING:
            case UploadState.STARTED:
            case undefined: {
              console.error('Cannot remove uploads in progress');
              return current;
            }
          }
        });
      }

      return uploadingAsset.filter((a) => a.id !== id);
    });
  };

  const dismissErrors = () =>
    uploadAssets.update((value) =>
      value.filter((e) => {
        const shouldRemove = e.state === UploadState.ERROR || e.state === UploadState.DUPLICATED;
        if (shouldRemove) {
          lastProgressUpdate.delete(e.id);
        }
        return !shouldRemove;
      }),
    );

  const reset = () => {
    lastProgressUpdate.clear();
    uploadAssets.set([]);
    stats.set({ errors: 0, duplicates: 0, success: 0, total: 0 });
  };

  const track = (value: 'success' | 'duplicate' | 'error') => {
    stats.update((current) => {
      switch (value) {
        case 'success': {
          return { ...current, success: current.success + 1 };
        }

        case 'duplicate': {
          return { ...current, duplicates: current.duplicates + 1 };
        }

        case 'error': {
          return { ...current, errors: current.errors + 1 };
        }
      }
    });
  };

  return {
    stats,
    remainingUploads,
    isDismissible,
    isUploading,
    track,
    dismissErrors,
    reset,
    markStarted,
    addItem,
    addItems,
    updateItem,
    removeItem,
    updateProgress,
    subscribe,
  };
}

export const uploadAssetsStore = createUploadStore();
