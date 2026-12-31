import {
  deriveThemeNameFromFileName,
  getCssByteLength,
  parseThemeFileContent,
  serializeThemeAsJson,
  slugifyThemeFileName,
  validateCustomThemeCss,
} from '#lib/themes/parser.ts';
import { CUSTOM_THEME_STARTER_CSS, PRESET_THEMES, getPresetTheme, isPresetThemeId } from '#lib/themes/presets.ts';
import { describe, expect, it } from 'vitest';

describe('theme presets', () => {
  it('provides default plus 6 distinct pre-made themes with light and dark tokens', () => {
    expect(PRESET_THEMES).toHaveLength(7);

    const ids = PRESET_THEMES.map((theme) => theme.id);
    expect(new Set(ids).size).toBe(7);
    expect(ids).toEqual([
      'default',
      'midnight-ocean',
      'nordic-frost',
      'catppuccin',
      'forest-moss',
      'amber-noir',
      'lumina-studio',
    ]);

    for (const preset of PRESET_THEMES) {
      expect(isPresetThemeId(preset.id)).toBe(true);
      expect(preset.preview.light.primary).toMatch(/^#/);
      expect(preset.preview.dark.primary).toMatch(/^#/);

      if (preset.id === 'default') {
        expect(preset.css).toBe('');
      } else {
        expect(preset.css).toContain(':root.light');
        expect(preset.css).toContain(':root.dark');
        expect(preset.css).toContain('--immich-ui-primary-500:');
        expect(preset.css).toContain('--immich-dark-bg:');
      }
    }

    expect(getPresetTheme('lumina-studio').uiStyle).toBe('studio');
  });

  it('falls back to default preset for unknown ids', () => {
    expect(getPresetTheme('nonexistent').id).toBe('default');
    expect(getPresetTheme(null).id).toBe('default');
    expect(getPresetTheme('nordic-frost').id).toBe('nordic-frost');
  });

  it('ships a valid starter CSS template', () => {
    expect(validateCustomThemeCss(CUSTOM_THEME_STARTER_CSS, 102_400)).toEqual({ valid: true });
  });
});

describe('theme parser', () => {
  it('derives readable names from filenames', () => {
    expect(deriveThemeNameFromFileName('solarized-dark_v2.css')).toBe('Solarized Dark V2');
    expect(deriveThemeNameFromFileName('my_theme.JSON')).toBe('My Theme');
    expect(deriveThemeNameFromFileName('.css')).toBe('Custom Theme');
  });

  it('parses a raw .css theme file', () => {
    const result = parseThemeFileContent('ocean-breeze.css', '  :root { --immich-ui-primary-500: #0ea5e9; }  ', 10_000);
    expect(result).toEqual({
      name: 'Ocean Breeze',
      description: '',
      css: ':root { --immich-ui-primary-500: #0ea5e9; }',
      fileName: 'ocean-breeze.css',
    });
  });

  it('parses a .json theme file with token maps and extra css', () => {
    const payload = JSON.stringify({
      name: 'Solar Dark',
      description: 'Warm amber accents',
      light: { 'primary-500': '#b45309', '--immich-bg': '255 251 235', bad: 'red; } body { display: none' },
      dark: { '--immich-ui-light': '#0f0d0a', '--immich-ui-primary-500': '#fbbf24' },
      css: 'body { letter-spacing: 0.2px; }',
    });

    const result = parseThemeFileContent('solar.json', payload, 10_000);
    expect(result.name).toBe('Solar Dark');
    expect(result.description).toBe('Warm amber accents');
    expect(result.css).toContain('--immich-ui-primary-500: #b45309;');
    expect(result.css).toContain('--immich-bg: 255 251 235;');
    expect(result.css).toContain('--immich-ui-light: #0f0d0a;');
    expect(result.css).toContain('body { letter-spacing: 0.2px; }');
    expect(result.css).not.toContain('display: none');
  });

  it('rejects unsupported extensions, empty css, invalid json, and oversized files', () => {
    expect(() => parseThemeFileContent('theme.txt', ':root {}', 10_000)).toThrow(/Unsupported file type/);
    expect(() => parseThemeFileContent('empty.css', ' '.repeat(3), 10_000)).toThrow(/cannot be empty/);
    expect(() => parseThemeFileContent('broken.json', '{bad json', 10_000)).toThrow(/Invalid JSON/);
    expect(() => parseThemeFileContent('huge.css', ':root { color: red; }', 5)).toThrow(/exceeds the maximum/);
    expect(validateCustomThemeCss(':root { color: red; }', 0)).toEqual({ valid: true });
  });

  it('serializes and slugifies custom themes for export', () => {
    const json = serializeThemeAsJson({
      name: 'My Neon Theme!',
      description: 'Bright',
      css: ':root { --immich-ui-primary-500: #22d3ee; }',
    });
    expect(JSON.parse(json)).toEqual({
      name: 'My Neon Theme!',
      description: 'Bright',
      css: ':root { --immich-ui-primary-500: #22d3ee; }',
    });
    expect(slugifyThemeFileName('My Neon Theme!')).toBe('my-neon-theme');
    expect(slugifyThemeFileName('!!!')).toBe('custom-theme');
    expect(getCssByteLength('abc')).toBe(3);
  });
});
