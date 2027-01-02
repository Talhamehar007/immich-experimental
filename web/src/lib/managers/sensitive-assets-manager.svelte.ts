import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { getSensitiveAssets, setAssetSensitivity, type AssetSensitivityResponseDto } from '@immich/sdk';
import { SvelteSet } from 'svelte/reactivity';

class SensitiveAssetsManager {
  ids = new SvelteSet<string>();
  #loaded = false;
  #loadingPromise: Promise<void> | null = null;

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

    this.#loadingPromise = getSensitiveAssets()
      .then(({ assetIds }) => {
        this.ids.clear();
        for (const id of assetIds) {
          this.ids.add(id);
        }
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
      if (response.isSensitive) {
        this.ids.add(assetId);
      } else {
        this.ids.delete(assetId);
      }
      return response;
    } catch (error) {
      if (previous) {
        this.ids.add(assetId);
      } else {
        this.ids.delete(assetId);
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
    this.ids.clear();
    this.#loaded = false;
    this.#loadingPromise = null;
  }
}

export const sensitiveAssetsManager = new SensitiveAssetsManager();
