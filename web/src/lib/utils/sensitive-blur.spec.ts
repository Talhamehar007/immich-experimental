import { sensitiveAssetsManager } from '#lib/managers/sensitive-assets-manager.svelte.ts';
import { getSensitiveBlurClass, shouldBlurSensitiveAsset } from '#lib/utils/sensitive-blur.ts';
import { afterEach, describe, expect, it } from 'vitest';

describe('sensitive-blur helpers', () => {
  afterEach(() => {
    sensitiveAssetsManager.reset();
  });

  it('returns intensity-appropriate blur classes with and without hover reveal', () => {
    expect(getSensitiveBlurClass('subtle', false)).toContain('blur-md');
    expect(getSensitiveBlurClass('medium', false)).toContain('blur-xl');
    expect(getSensitiveBlurClass('strong', false)).toContain('blur-2xl');
    expect(getSensitiveBlurClass('medium', false)).not.toContain('group-hover:blur-none');
    expect(getSensitiveBlurClass('medium', true)).toContain('group-hover:blur-none');
  });

  it('evaluates shouldBlurSensitiveAsset from settings and sensitiveAssetsManager membership', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    sensitiveAssetsManager.ids.add(id);

    expect(
      shouldBlurSensitiveAsset(id, { enabled: true, intensity: 'medium', revealOnHover: true, showBadge: true }),
    ).toBe(true);
    expect(
      shouldBlurSensitiveAsset(id, { enabled: false, intensity: 'medium', revealOnHover: true, showBadge: true }),
    ).toBe(false);
    expect(
      shouldBlurSensitiveAsset(null, { enabled: true, intensity: 'medium', revealOnHover: true, showBadge: true }),
    ).toBe(false);
  });
});
