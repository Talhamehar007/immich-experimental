import { parseThemeFileContent, validateCustomThemeCss } from '#lib/themes/parser.ts';
import {
  PRESET_THEMES,
  getPresetTheme,
  isPresetThemeId,
  type CustomTheme,
  type CustomThemeSource,
  type PresetTheme,
} from '#lib/themes/presets.ts';
import { browser } from '$app/env';

const STORAGE_STATE_KEY = 'lumina-theme-state';
const STORAGE_ACTIVE_CSS_KEY = 'lumina-active-theme-css';
const STORAGE_ACTIVE_ID_KEY = 'lumina-active-theme-id';
const CUSTOM_LINK_ID = 'lumina-custom-theme';
const CUSTOM_THEME_PREFIX = 'custom:';

export interface ServerThemePolicy {
  preset: string;
  allowUserThemes: boolean;
  maxCustomThemesPerUser: number;
  maxCustomCssBytes: number;
}

interface StoredThemeState {
  activeThemeId: string | null;
  customThemes: CustomTheme[];
}

const defaultServerPolicy: ServerThemePolicy = {
  preset: 'default',
  allowUserThemes: true,
  maxCustomThemesPerUser: 20,
  maxCustomCssBytes: 102_400,
};

const createCustomThemeId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
};

const isCustomThemeObject = (value: unknown): value is CustomTheme => {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.name === 'string' &&
    typeof candidate.css === 'string' &&
    (candidate.source === 'code' || candidate.source === 'file')
  );
};

class ThemePresetManager {
  #activeThemeId = $state<string | null>(null);
  #customThemes = $state<CustomTheme[]>([]);
  #serverPolicy = $state<ServerThemePolicy>({ ...defaultServerPolicy });
  #previewCss = $state<string | null>(null);
  #initialized = false;
  #currentBlobUrl: string | null = null;
  #appliedCustomCss = '';

  get presets(): readonly PresetTheme[] {
    return PRESET_THEMES;
  }

  get serverPolicy(): ServerThemePolicy {
    return this.#serverPolicy;
  }

  get allowUserThemes(): boolean {
    return this.#serverPolicy.allowUserThemes;
  }

  get customThemes(): CustomTheme[] {
    return this.#customThemes;
  }

  get userSelectedThemeId(): string | null {
    return this.#activeThemeId;
  }

  get effectiveThemeId(): string {
    if (!this.#serverPolicy.allowUserThemes) {
      return getPresetTheme(this.#serverPolicy.preset).id;
    }

    if (this.#activeThemeId) {
      if (isPresetThemeId(this.#activeThemeId)) {
        return this.#activeThemeId;
      }
      if (this.#activeThemeId.startsWith(CUSTOM_THEME_PREFIX)) {
        const customId = this.#activeThemeId.slice(CUSTOM_THEME_PREFIX.length);
        if (this.#customThemes.some((theme) => theme.id === customId)) {
          return this.#activeThemeId;
        }
      }
    }

    return getPresetTheme(this.#serverPolicy.preset).id;
  }

  get isAtCustomThemeLimit(): boolean {
    const limit = this.#serverPolicy.maxCustomThemesPerUser;
    return limit > 0 && this.#customThemes.length >= limit;
  }

  get activeCustomCss(): string {
    if (this.#previewCss !== null) {
      return this.#previewCss;
    }

    const id = this.effectiveThemeId;
    if (id.startsWith(CUSTOM_THEME_PREFIX)) {
      const customId = id.slice(CUSTOM_THEME_PREFIX.length);
      return this.#customThemes.find((theme) => theme.id === customId)?.css ?? '';
    }

    return '';
  }

  init() {
    if (!browser || this.#initialized) {
      return;
    }
    this.#initialized = true;

    const url = new URL(location.href);
    if (url.searchParams.get('resetTheme') === '1') {
      this.#loadFromStorage();
      this.#activeThemeId = 'default';
      try {
        this.#persistState();
      } catch {
        // ignore storage quota errors during reset
      }
      this.#applyToDom();
      url.searchParams.delete('resetTheme');
      history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
      return;
    }

    this.#loadFromStorage();
    this.#applyToDom();
  }

  syncServerPolicy(policy: Partial<ServerThemePolicy> | undefined) {
    if (!policy) {
      return;
    }
    const next: ServerThemePolicy = {
      preset: typeof policy.preset === 'string' && policy.preset ? policy.preset : defaultServerPolicy.preset,
      allowUserThemes:
        typeof policy.allowUserThemes === 'boolean' ? policy.allowUserThemes : defaultServerPolicy.allowUserThemes,
      maxCustomThemesPerUser:
        typeof policy.maxCustomThemesPerUser === 'number'
          ? policy.maxCustomThemesPerUser
          : defaultServerPolicy.maxCustomThemesPerUser,
      maxCustomCssBytes:
        typeof policy.maxCustomCssBytes === 'number' ? policy.maxCustomCssBytes : defaultServerPolicy.maxCustomCssBytes,
    };

    if (
      next.preset === this.#serverPolicy.preset &&
      next.allowUserThemes === this.#serverPolicy.allowUserThemes &&
      next.maxCustomThemesPerUser === this.#serverPolicy.maxCustomThemesPerUser &&
      next.maxCustomCssBytes === this.#serverPolicy.maxCustomCssBytes
    ) {
      this.#applyToDom();
      return;
    }

    this.#serverPolicy = next;
    this.#applyToDom();
  }

  selectPreset(presetId: string) {
    if (!this.#serverPolicy.allowUserThemes) {
      return;
    }
    const preset = getPresetTheme(presetId);
    this.#activeThemeId = preset.id;
    this.#previewCss = null;
    this.#persistState();
    this.#applyToDom();
  }

  selectCustomTheme(customId: string) {
    if (!this.#serverPolicy.allowUserThemes) {
      return;
    }
    if (this.#customThemes.every((theme) => theme.id !== customId)) {
      return;
    }
    this.#activeThemeId = `${CUSTOM_THEME_PREFIX}${customId}`;
    this.#previewCss = null;
    this.#persistState();
    this.#applyToDom();
  }

  useServerDefault() {
    this.#activeThemeId = null;
    this.#previewCss = null;
    this.#persistState();
    this.#applyToDom();
  }

  resetToDefault() {
    this.#activeThemeId = 'default';
    this.#previewCss = null;
    this.#persistState();
    this.#applyToDom();
  }

  setLivePreview(css: string | null) {
    this.#previewCss = css;
    this.#applyToDom(false);
  }

  addCustomTheme(input: {
    name: string;
    description?: string;
    css: string;
    source: CustomThemeSource;
    fileName?: string;
    activate?: boolean;
  }): CustomTheme {
    if (!this.#serverPolicy.allowUserThemes) {
      throw new Error('Custom themes are disabled by the server administrator.');
    }

    if (this.isAtCustomThemeLimit) {
      throw new Error(
        `Maximum of ${this.#serverPolicy.maxCustomThemesPerUser} custom themes reached. Delete an existing theme to add another.`,
      );
    }

    const name = input.name.trim().slice(0, 64);
    if (!name) {
      throw new Error('Theme name is required.');
    }

    const check = validateCustomThemeCss(input.css, this.#serverPolicy.maxCustomCssBytes);
    if (!check.valid) {
      throw new Error(check.error);
    }

    const now = new Date().toISOString();
    const created: CustomTheme = {
      id: createCustomThemeId(),
      name,
      description: (input.description ?? '').trim().slice(0, 160),
      css: input.css.trim(),
      source: input.source,
      fileName: input.fileName,
      createdAt: now,
      updatedAt: now,
    };

    const prevThemes = this.#customThemes;
    const prevActive = this.#activeThemeId;
    this.#customThemes = [created, ...this.#customThemes];
    if (input.activate ?? true) {
      this.#activeThemeId = `${CUSTOM_THEME_PREFIX}${created.id}`;
    }
    this.#previewCss = null;
    try {
      this.#persistState();
    } catch (error) {
      this.#customThemes = prevThemes;
      this.#activeThemeId = prevActive;
      throw error;
    }
    this.#applyToDom();
    return created;
  }

  updateCustomTheme(
    customId: string,
    patch: {
      name: string;
      description?: string;
      css: string;
      source?: CustomThemeSource;
      fileName?: string;
      activate?: boolean;
    },
  ): CustomTheme {
    const existing = this.#customThemes.find((theme) => theme.id === customId);
    if (!existing) {
      throw new Error('Theme not found.');
    }

    const name = patch.name.trim().slice(0, 64);
    if (!name) {
      throw new Error('Theme name is required.');
    }

    const check = validateCustomThemeCss(patch.css, this.#serverPolicy.maxCustomCssBytes);
    if (!check.valid) {
      throw new Error(check.error);
    }

    const updated: CustomTheme = {
      ...existing,
      name,
      description: (patch.description ?? '').trim().slice(0, 160),
      css: patch.css.trim(),
      source: patch.source ?? existing.source,
      fileName: patch.fileName ?? existing.fileName,
      updatedAt: new Date().toISOString(),
    };

    const prevThemes = this.#customThemes;
    const prevActive = this.#activeThemeId;
    this.#customThemes = this.#customThemes.map((theme) => (theme.id === customId ? updated : theme));
    if (patch.activate) {
      this.#activeThemeId = `${CUSTOM_THEME_PREFIX}${updated.id}`;
    }
    this.#previewCss = null;
    try {
      this.#persistState();
    } catch (error) {
      this.#customThemes = prevThemes;
      this.#activeThemeId = prevActive;
      throw error;
    }
    this.#applyToDom();
    return updated;
  }

  deleteCustomTheme(customId: string) {
    this.#customThemes = this.#customThemes.filter((theme) => theme.id !== customId);
    if (this.#activeThemeId === `${CUSTOM_THEME_PREFIX}${customId}`) {
      this.#activeThemeId = null;
    }
    this.#previewCss = null;
    this.#persistState();
    this.#applyToDom();
  }

  async importThemeFile(file: File, activate = true): Promise<CustomTheme> {
    const content = await file.text();
    const parsed = parseThemeFileContent(file.name, content, this.#serverPolicy.maxCustomCssBytes);
    return this.addCustomTheme({
      name: parsed.name,
      description: parsed.description,
      css: parsed.css,
      source: 'file',
      fileName: parsed.fileName,
      activate,
    });
  }

  reloadGlobalCustomCss() {
    if (!browser) {
      return;
    }
    const link = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"][href^="/custom.css"]');
    if (link) {
      link.href = `/custom.css?t=${Date.now()}`;
    }
  }

  #loadFromStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_STATE_KEY);
      if (!raw) {
        return;
      }
      const parsed = JSON.parse(raw) as Partial<StoredThemeState>;
      this.#activeThemeId = typeof parsed.activeThemeId === 'string' ? parsed.activeThemeId : null;
      this.#customThemes = Array.isArray(parsed.customThemes)
        ? parsed.customThemes.filter((entry) => isCustomThemeObject(entry))
        : [];
    } catch {
      this.#activeThemeId = null;
      this.#customThemes = [];
    }
  }

  #persistState() {
    if (!browser) {
      return;
    }
    const state: StoredThemeState = {
      activeThemeId: this.#activeThemeId,
      customThemes: this.#customThemes,
    };
    try {
      localStorage.setItem(STORAGE_STATE_KEY, JSON.stringify(state));
    } catch (error) {
      throw new Error(
        error instanceof Error && error.name === 'QuotaExceededError'
          ? 'Browser storage quota exceeded. Delete an unused custom theme or reduce CSS size and try again.'
          : 'Unable to save theme to browser storage.',
      );
    }
  }

  #applyCustomStylesheet(css: string) {
    const existing = document.querySelector<HTMLLinkElement>(`link#${CUSTOM_LINK_ID}`);
    if (css === this.#appliedCustomCss && Boolean(css) === Boolean(existing)) {
      return;
    }

    const previousBlobUrl = this.#currentBlobUrl;
    this.#appliedCustomCss = css;

    if (!css) {
      if (existing) {
        const oldHref = existing.href;
        existing.remove();
        if (oldHref.startsWith('blob:') && oldHref !== previousBlobUrl) {
          URL.revokeObjectURL(oldHref);
        }
      }
      this.#currentBlobUrl = null;
      if (previousBlobUrl) {
        URL.revokeObjectURL(previousBlobUrl);
      }
      return;
    }

    const blobUrl = URL.createObjectURL(new Blob([css], { type: 'text/css' }));
    this.#currentBlobUrl = blobUrl;

    if (existing) {
      const oldHref = existing.href;
      existing.href = blobUrl;
      if (oldHref.startsWith('blob:') && oldHref !== blobUrl) {
        URL.revokeObjectURL(oldHref);
      }
    } else {
      const link = document.createElement('link');
      link.id = CUSTOM_LINK_ID;
      link.rel = 'stylesheet';
      link.href = blobUrl;
      const customCssLink = document.querySelector('link[rel="stylesheet"][href^="/custom.css"]');
      if (customCssLink?.parentNode) {
        customCssLink.parentNode.insertBefore(link, customCssLink);
      } else {
        document.head.append(link);
      }
    }

    if (previousBlobUrl && previousBlobUrl !== blobUrl) {
      URL.revokeObjectURL(previousBlobUrl);
    }
  }

  #applyToDom(syncCache = true) {
    if (!browser) {
      return;
    }
    const customCss = this.activeCustomCss;
    const effectiveId = this.#previewCss === null ? this.effectiveThemeId : 'preview';

    document.documentElement.dataset.luminaTheme = effectiveId;
    this.#applyCustomStylesheet(customCss);

    if (syncCache) {
      try {
        if (customCss) {
          localStorage.setItem(STORAGE_ACTIVE_CSS_KEY, customCss);
        } else {
          localStorage.removeItem(STORAGE_ACTIVE_CSS_KEY);
        }
        localStorage.setItem(STORAGE_ACTIVE_ID_KEY, this.effectiveThemeId);
      } catch {
        // ignore storage quota errors
      }
    }
  }
}

export const themePresetManager = new ThemePresetManager();
