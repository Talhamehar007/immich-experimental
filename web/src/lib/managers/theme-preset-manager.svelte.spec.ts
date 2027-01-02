import { themePresetManager } from '#lib/managers/theme-preset-manager.svelte.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('ThemePresetManager persistence & rollback', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('rolls back custom theme creation and throws an actionable error when localStorage quota is exceeded', () => {
    const beforeCount = themePresetManager.customThemes.length;
    const beforeActive = themePresetManager.effectiveThemeId;

    const quotaError = new Error('Storage full');
    quotaError.name = 'QuotaExceededError';
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw quotaError;
    });

    expect(() =>
      themePresetManager.addCustomTheme({
        name: 'Too Big',
        css: ':root { --test: 1; }',
        source: 'code',
        activate: true,
      }),
    ).toThrow(/quota exceeded/i);

    expect(themePresetManager.customThemes.length).toBe(beforeCount);
    expect(themePresetManager.effectiveThemeId).toBe(beforeActive);
  });
});
