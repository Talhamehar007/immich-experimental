import type { CustomTheme } from './presets.ts';

export interface ParsedThemeImport {
  name: string;
  description: string;
  css: string;
  fileName: string;
}

interface JsonThemePayload {
  name?: unknown;
  description?: unknown;
  css?: unknown;
  light?: unknown;
  dark?: unknown;
}

const cssVarNamePattern = /^--[\w-]+$/;

const normalizeTokenMap = (tokens: unknown): string => {
  if (!tokens || typeof tokens !== 'object' || Array.isArray(tokens)) {
    return '';
  }

  const lines: string[] = [];
  for (const [rawKey, rawValue] of Object.entries(tokens)) {
    if (typeof rawValue !== 'string') {
      continue;
    }
    const value = rawValue.trim();
    if (!value || value.includes('}') || value.includes(';')) {
      continue;
    }
    const key = rawKey.startsWith('--') ? rawKey : `--immich-ui-${rawKey}`;
    if (!cssVarNamePattern.test(key)) {
      continue;
    }
    lines.push(`  ${key}: ${value};`);
  }

  return lines.join('\n');
};

export const getCssByteLength = (css: string): number => new TextEncoder().encode(css).length;

export const validateCustomThemeCss = (css: string, maxBytes: number): { valid: boolean; error?: string } => {
  const trimmed = css.trim();
  if (!trimmed) {
    return { valid: false, error: 'Theme CSS cannot be empty.' };
  }

  const bytes = getCssByteLength(trimmed);
  if (maxBytes > 0 && bytes > maxBytes) {
    return {
      valid: false,
      error: `Theme CSS (${bytes.toLocaleString()} bytes) exceeds the maximum allowed size (${maxBytes.toLocaleString()} bytes).`,
    };
  }

  return { valid: true };
};

export const deriveThemeNameFromFileName = (fileName: string): string => {
  const withoutExt = fileName.replace(/\.(css|json)$/i, '');
  const cleaned = withoutExt.replaceAll(/[_-]+/g, ' ').replaceAll(/\s+/g, ' ').trim();
  if (!cleaned) {
    return 'Custom Theme';
  }
  return cleaned.replaceAll(/\b\w/g, (ch) => ch.toUpperCase());
};

export const parseThemeFileContent = (fileName: string, rawContent: string, maxBytes: number): ParsedThemeImport => {
  const lower = fileName.toLowerCase();
  const isJson = lower.endsWith('.json');
  const isCss = lower.endsWith('.css');

  if (!isJson && !isCss) {
    throw new Error('Unsupported file type. Please upload a .css or .json theme file.');
  }

  if (isCss) {
    const css = rawContent.trim();
    const check = validateCustomThemeCss(css, maxBytes);
    if (!check.valid) {
      throw new Error(check.error);
    }

    return {
      name: deriveThemeNameFromFileName(fileName),
      description: '',
      css,
      fileName,
    };
  }

  let parsed: JsonThemePayload;
  try {
    parsed = JSON.parse(rawContent) as JsonThemePayload;
  } catch {
    throw new Error('Invalid JSON theme file.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('JSON theme file must contain an object.');
  }

  const sections: string[] = [];
  const lightBlock = normalizeTokenMap(parsed.light);
  if (lightBlock) {
    sections.push(`:root,\n:root.light {\n${lightBlock}\n}`);
  }

  const darkBlock = normalizeTokenMap(parsed.dark);
  if (darkBlock) {
    sections.push(`:root.dark {\n${darkBlock}\n}`);
  }

  if (typeof parsed.css === 'string' && parsed.css.trim()) {
    sections.push(parsed.css.trim());
  }

  const combinedCss = sections.join('\n\n').trim();
  const check = validateCustomThemeCss(combinedCss, maxBytes);
  if (!check.valid) {
    throw new Error(check.error ?? 'JSON theme must include a "css" string or "light"/"dark" CSS variable maps.');
  }

  const name =
    typeof parsed.name === 'string' && parsed.name.trim()
      ? parsed.name.trim().slice(0, 64)
      : deriveThemeNameFromFileName(fileName);
  const description = typeof parsed.description === 'string' ? parsed.description.trim().slice(0, 160) : '';

  return {
    name,
    description,
    css: combinedCss,
    fileName,
  };
};

export const serializeThemeAsJson = (theme: Pick<CustomTheme, 'name' | 'description' | 'css'>): string =>
  JSON.stringify(
    {
      name: theme.name,
      description: theme.description,
      css: theme.css,
    },
    null,
    2,
  );

export const slugifyThemeFileName = (name: string): string => {
  const slug = name
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '');
  return slug || 'custom-theme';
};
