import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import {
  bulkSetAssetSensitivity,
  getSensitiveAssets,
  setAssetSensitivity,
  type AssetSensitivityResponseDto,
  type BulkSetAssetSensitivityResponseDto,
} from '@immich/sdk';
import { SvelteSet } from 'svelte/reactivity';

class SensitiveAssetsManager {
  ids = new SvelteSet<string>();
  #loaded = false;
  #loadingPromise: Promise<void> | null = null;
  #queuedForceReload = false;
  #resetEpoch = 0;
  #pendingOverrides = new Map<string, boolean>();

  constructor() {
    eventManager.on({
      AuthUserLoaded: () => {
        void this.load(true);
      },
      AuthLogout: () => {
        this.reset();
      },
    });
  }

  get count() {
    return this.ids.size;
  }

  isSensitive(assetId: string | null | undefined): boolean {
    if (!assetId) {
      return false;
    }
    return this.ids.has(assetId);
  }

  isSensitiveUrl(url: string | null | undefined): boolean {
    if (!url) {
      return false;
    }
    const match = /\/assets\/([0-9a-f-]{36})\//i.exec(url);
    return Boolean(match && this.ids.has(match[1]));
  }

  async load(force = false): Promise<void> {
    if (!authManager.authenticated || authManager.isSharedLink) {
      return;
    }

    if (this.#loaded && !force) {
      return;
    }

    if (this.#loadingPromise) {
      if (force) {
        this.#queuedForceReload = true;
      }
      await this.#loadingPromise;
      if (this.#queuedForceReload) {
        this.#queuedForceReload = false;
        return this.load(true);
      }
      const nextPending: Promise<void> | null = this.#loadingPromise;
      if (nextPending !== null) {
        await nextPending;
      }
      return;
    }

    const epoch = this.#resetEpoch;
    this.#pendingOverrides.clear();

    const runLoad = async () => {
      try {
        const { assetIds } = await getSensitiveAssets();
        if (this.#resetEpoch !== epoch) {
          return;
        }
        this.ids.clear();
        for (const id of assetIds) {
          this.ids.add(id);
        }
        for (const [id, isSensitive] of this.#pendingOverrides) {
          if (isSensitive) {
            this.ids.add(id);
          } else {
            this.ids.delete(id);
          }
        }
        this.#pendingOverrides.clear();
        this.#loaded = true;
      } catch {
        // ignore transient load failures
      } finally {
        if (this.#loadingPromise === pending) {
          this.#loadingPromise = null;
        }
      }
    };

    const pending = runLoad();
    this.#loadingPromise = pending;
    await pending;

    if (this.#queuedForceReload && this.#resetEpoch === epoch) {
      this.#queuedForceReload = false;
      return this.load(true);
    }
  }

  async setSensitive(assetId: string, isSensitive: boolean): Promise<AssetSensitivityResponseDto> {
    const previous = this.ids.has(assetId);
    if (this.#loadingPromise) {
      this.#pendingOverrides.set(assetId, isSensitive);
    }
    if (isSensitive) {
      this.ids.add(assetId);
    } else {
      this.ids.delete(assetId);
    }

    try {
      const response = await setAssetSensitivity({
        id: assetId,
        setAssetSensitivityDto: { isSensitive },
      });
      if (this.#loadingPromise) {
        this.#pendingOverrides.set(assetId, response.isSensitive);
      }
      if (response.isSensitive) {
        this.ids.add(assetId);
      } else {
        this.ids.delete(assetId);
      }
      return response;
    } catch (error) {
      if (this.#loadingPromise) {
        this.#pendingOverrides.set(assetId, previous);
      }
      if (previous) {
        this.ids.add(assetId);
      } else {
        this.ids.delete(assetId);
      }
      throw error;
    }
  }

  async setBulkSensitive(assetIds: string[], isSensitive: boolean): Promise<BulkSetAssetSensitivityResponseDto> {
    const uniqueIds = [...new Set(assetIds)];
    if (uniqueIds.length === 0) {
      return { appliedCount: 0 };
    }

    const previous = new Map<string, boolean>(uniqueIds.map((id) => [id, this.ids.has(id)]));
    for (const id of uniqueIds) {
      if (this.#loadingPromise) {
        this.#pendingOverrides.set(id, isSensitive);
      }
      if (isSensitive) {
        this.ids.add(id);
      } else {
        this.ids.delete(id);
      }
    }

    const BULK_CHUNK_SIZE = 1000;
    const committedIds = new Set<string>();
    let totalApplied = 0;
    try {
      for (let i = 0; i < uniqueIds.length; i += BULK_CHUNK_SIZE) {
        const chunk = uniqueIds.slice(i, i + BULK_CHUNK_SIZE);
        const res = await bulkSetAssetSensitivity({
          bulkSetAssetSensitivityDto: { assetIds: chunk, isSensitive },
        });
        for (const id of chunk) {
          committedIds.add(id);
        }
        totalApplied += res.appliedCount;
      }
      return { appliedCount: totalApplied };
    } catch (error) {
      for (const [id, wasSensitive] of previous) {
        if (committedIds.has(id)) {
          continue;
        }
        if (this.#loadingPromise) {
          this.#pendingOverrides.set(id, wasSensitive);
        }
        if (wasSensitive) {
          this.ids.add(id);
        } else {
          this.ids.delete(id);
        }
      }
      throw error;
    }
  }

  async toggle(assetId: string): Promise<AssetSensitivityResponseDto> {
    return this.setSensitive(assetId, !this.isSensitive(assetId));
  }

  async refresh(): Promise<void> {
    await this.load(true);
  }

  reset(): void {
    this.#resetEpoch += 1;
    this.#queuedForceReload = false;
    this.ids.clear();
    this.#pendingOverrides.clear();
    this.#loaded = false;
    this.#loadingPromise = null;
  }
}

export const sensitiveAssetsManager = new SensitiveAssetsManager();
