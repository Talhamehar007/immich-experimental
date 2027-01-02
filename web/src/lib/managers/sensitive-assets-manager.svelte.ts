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
      return this.#loadingPromise;
    }

    const epoch = this.#resetEpoch;
    this.#pendingOverrides.clear();

    this.#loadingPromise = getSensitiveAssets()
      .then(({ assetIds }) => {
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
      })
      .catch(() => {})
      .finally(() => {
        this.#loadingPromise = null;
      });

    return this.#loadingPromise;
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

    try {
      return await bulkSetAssetSensitivity({
        bulkSetAssetSensitivityDto: { assetIds: uniqueIds, isSensitive },
      });
    } catch (error) {
      for (const [id, wasSensitive] of previous) {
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
    this.ids.clear();
    this.#pendingOverrides.clear();
    this.#loaded = false;
    this.#loadingPromise = null;
  }
}

export const sensitiveAssetsManager = new SensitiveAssetsManager();
