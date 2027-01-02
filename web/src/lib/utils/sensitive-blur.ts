import { sensitiveAssetsManager } from '#lib/managers/sensitive-assets-manager.svelte.ts';
import type { NsfwBlurIntensity, NsfwDisplaySettings } from '#lib/stores/preferences.store.ts';

export const getSensitiveBlurClass = (intensity: NsfwBlurIntensity, revealOnHover: boolean): string => {
  const blurLevel = intensity === 'subtle' ? 'blur-md' : intensity === 'strong' ? 'blur-2xl' : 'blur-xl';
  const base = `scale-110 ${blurLevel} brightness-75 transition-all duration-200`;
  return revealOnHover ? `${base} group-hover:scale-100 group-hover:blur-none group-hover:brightness-100` : base;
};

export const shouldBlurSensitiveAsset = (
  assetId: string | null | undefined,
  settings: NsfwDisplaySettings,
): boolean => {
  return Boolean(settings.enabled && assetId && sensitiveAssetsManager.isSensitive(assetId));
};
