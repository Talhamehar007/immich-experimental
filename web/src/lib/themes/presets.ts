export type PresetThemeId =
  'default' | 'midnight-ocean' | 'nordic-frost' | 'catppuccin' | 'forest-moss' | 'amber-noir' | 'lumina-studio';

export interface ThemeSwatchSet {
  bg: string;
  surface: string;
  border: string;
  primary: string;
  text: string;
  muted: string;
}

export type PresetThemeNameKey =
  | 'theme_preset_default_name'
  | 'theme_preset_midnight_ocean_name'
  | 'theme_preset_nordic_frost_name'
  | 'theme_preset_catppuccin_name'
  | 'theme_preset_forest_moss_name'
  | 'theme_preset_amber_noir_name'
  | 'theme_preset_lumina_studio_name';

export type PresetThemeDescriptionKey =
  | 'theme_preset_default_description'
  | 'theme_preset_midnight_ocean_description'
  | 'theme_preset_nordic_frost_description'
  | 'theme_preset_catppuccin_description'
  | 'theme_preset_forest_moss_description'
  | 'theme_preset_amber_noir_description'
  | 'theme_preset_lumina_studio_description';

export interface PresetTheme {
  id: PresetThemeId;
  nameKey: PresetThemeNameKey;
  descriptionKey: PresetThemeDescriptionKey;
  uiStyle?: 'studio';
  preview: {
    light: ThemeSwatchSet;
    dark: ThemeSwatchSet;
  };
  css: string;
}

export type CustomThemeSource = 'code' | 'file';

export interface CustomTheme {
  id: string;
  name: string;
  description: string;
  css: string;
  source: CustomThemeSource;
  fileName?: string;
  createdAt: string;
  updatedAt: string;
}

interface ColorScale {
  50: string;
  100: string;
  200: string;
  300: string;
  400: string;
  500: string;
  600: string;
  700: string;
  800: string;
  900: string;
  950: string;
}

interface ModeTokens {
  primary: ColorScale;
  light: ColorScale;
  dark: ColorScale;
  canvas: string;
  text: string;
  muted: string;
  subtle: string;
  border: string;
  legacyPrimaryRgb: string;
  legacyBgRgb: string;
  legacyFgRgb: string;
  legacyGrayRgb?: string;
}

const scaleVars = (prefix: string, scale: ColorScale): string =>
  Object.entries(scale)
    .map(([stop, value]) => `  --immich-ui-${prefix}-${stop}: ${value};`)
    .join('\n');

const buildPresetCss = (light: ModeTokens, dark: ModeTokens): string => `:root,
:root.light {
${scaleVars('primary', light.primary)}
${scaleVars('light', light.light)}
${scaleVars('dark', light.dark)}
  --immich-ui-light: ${light.canvas};
  --immich-ui-dark: ${light.text};
  --immich-ui-muted: ${light.muted};
  --immich-ui-gray: ${light.subtle};
  --immich-ui-default-border: ${light.border};
  --immich-primary: ${light.legacyPrimaryRgb};
  --immich-bg: ${light.legacyBgRgb};
  --immich-fg: ${light.legacyFgRgb};
}

:root.dark {
${scaleVars('primary', dark.primary)}
${scaleVars('light', dark.light)}
${scaleVars('dark', dark.dark)}
  --immich-ui-light: ${dark.canvas};
  --immich-ui-dark: ${dark.text};
  --immich-ui-muted: ${dark.muted};
  --immich-ui-gray: ${dark.subtle};
  --immich-ui-default-border: ${dark.border};
  --immich-dark-primary: ${dark.legacyPrimaryRgb};
  --immich-dark-bg: ${dark.legacyBgRgb};
  --immich-dark-fg: ${dark.legacyFgRgb};
  --immich-dark-gray: ${dark.legacyGrayRgb ?? dark.legacyBgRgb};
}

html.light,
html.dark {
  background-color: var(--immich-ui-light);
}

body.asset-viewer-open {
  background-color: #000000;
}`;

const invertScale = (scale: ColorScale): ColorScale => ({
  50: scale[950],
  100: scale[900],
  200: scale[800],
  300: scale[700],
  400: scale[600],
  500: scale[500],
  600: scale[400],
  700: scale[300],
  800: scale[200],
  900: scale[100],
  950: scale[50],
});

const slateNeutrals: ColorScale = {
  50: '#f8fafc',
  100: '#f1f5f9',
  200: '#e2e8f0',
  300: '#cbd5e1',
  400: '#94a3b8',
  500: '#64748b',
  600: '#475569',
  700: '#334155',
  800: '#1e293b',
  900: '#0f172a',
  950: '#0b1120',
};

const nordNeutrals: ColorScale = {
  50: '#f5f7fa',
  100: '#eceff4',
  200: '#e5e9f0',
  300: '#d8dee9',
  400: '#a5b1c2',
  500: '#7b88a1',
  600: '#5b667a',
  700: '#4c566a',
  800: '#434c5e',
  900: '#3b4252',
  950: '#2e3440',
};

const catppuccinNeutrals: ColorScale = {
  50: '#eff1f5',
  100: '#e6e9ef',
  200: '#dce0e8',
  300: '#ccd0da',
  400: '#9ca0b0',
  500: '#7c7f93',
  600: '#6c6f85',
  700: '#585b70',
  800: '#45475a',
  900: '#313244',
  950: '#1e1e2e',
};

const forestNeutrals: ColorScale = {
  50: '#f6f9f7',
  100: '#ebf2ee',
  200: '#d8e6de',
  300: '#bfd4c8',
  400: '#8ea89a',
  500: '#627d6f',
  600: '#465e52',
  700: '#2f453b',
  800: '#1f332a',
  900: '#13201b',
  950: '#0c1411',
};

const amberNeutrals: ColorScale = {
  50: '#faf8f5',
  100: '#f3efe9',
  200: '#e7e0d6',
  300: '#d4c9ba',
  400: '#a89d8e',
  500: '#7d7468',
  600: '#5c544b',
  700: '#443d36',
  800: '#2d2824',
  900: '#1c1917',
  950: '#110f0d',
};

const studioLightNeutrals: ColorScale = {
  50: '#faf8f4',
  100: '#f3efe8',
  200: '#e6dfd4',
  300: '#d6cdc0',
  400: '#aba194',
  500: '#7f766b',
  600: '#635b52',
  700: '#49433c',
  800: '#312c27',
  900: '#1c1916',
  950: '#111114',
};

const studioDarkNeutrals: ColorScale = {
  50: '#111114',
  100: '#1a1a1f',
  200: '#26262e',
  300: '#363640',
  400: '#55545e',
  500: '#77747d',
  600: '#9c958c',
  700: '#c4bdb4',
  800: '#ded8cf',
  900: '#ede8df',
  950: '#f7f4ef',
};

export const PRESET_THEMES: readonly PresetTheme[] = [
  {
    id: 'default',
    nameKey: 'theme_preset_default_name',
    descriptionKey: 'theme_preset_default_description',
    preview: {
      light: {
        bg: '#ffffff',
        surface: '#f5f5f5',
        border: '#d4d4d4',
        primary: '#4250af',
        text: '#3f3f46',
        muted: '#71717a',
      },
      dark: {
        bg: '#000000',
        surface: '#16161c',
        border: '#262626',
        primary: '#accbfa',
        text: '#e5e7eb',
        muted: '#a1a1aa',
      },
    },
    css: '',
  },
  {
    id: 'midnight-ocean',
    nameKey: 'theme_preset_midnight_ocean_name',
    descriptionKey: 'theme_preset_midnight_ocean_description',
    preview: {
      light: {
        bg: '#f8fafc',
        surface: '#f1f5f9',
        border: '#cbd5e1',
        primary: '#0284c7',
        text: '#0f172a',
        muted: '#64748b',
      },
      dark: {
        bg: '#0b1120',
        surface: '#111b2e',
        border: '#1e293b',
        primary: '#38bdf8',
        text: '#e2e8f0',
        muted: '#94a3b8',
      },
    },
    css: buildPresetCss(
      {
        primary: {
          50: '#f0f9ff',
          100: '#e0f2fe',
          200: '#bae6fd',
          300: '#7dd3fc',
          400: '#38bdf8',
          500: '#0284c7',
          600: '#0369a1',
          700: '#075985',
          800: '#0c4a6e',
          900: '#082f49',
          950: '#051e30',
        },
        light: slateNeutrals,
        dark: invertScale(slateNeutrals),
        canvas: '#f8fafc',
        text: '#0f172a',
        muted: '#64748b',
        subtle: '#f1f5f9',
        border: '#cbd5e1',
        legacyPrimaryRgb: '2 132 199',
        legacyBgRgb: '248 250 252',
        legacyFgRgb: '15 23 42',
      },
      {
        primary: {
          50: '#0c1c2e',
          100: '#102840',
          200: '#143858',
          300: '#194d78',
          400: '#2474ad',
          500: '#38bdf8',
          600: '#7dd3fc',
          700: '#bae6fd',
          800: '#e0f2fe',
          900: '#f0f9ff',
          950: '#f8fcff',
        },
        light: invertScale(slateNeutrals),
        dark: slateNeutrals,
        canvas: '#0b1120',
        text: '#e2e8f0',
        muted: '#94a3b8',
        subtle: '#111b2e',
        border: '#1e293b',
        legacyPrimaryRgb: '56 189 248',
        legacyBgRgb: '11 17 32',
        legacyFgRgb: '226 232 240',
        legacyGrayRgb: '23 33 54',
      },
    ),
  },
  {
    id: 'nordic-frost',
    nameKey: 'theme_preset_nordic_frost_name',
    descriptionKey: 'theme_preset_nordic_frost_description',
    preview: {
      light: {
        bg: '#f5f7fa',
        surface: '#eceff4',
        border: '#d8dee9',
        primary: '#4c6b94',
        text: '#2e3440',
        muted: '#5b667a',
      },
      dark: {
        bg: '#242933',
        surface: '#2e3440',
        border: '#3b4252',
        primary: '#88c0d0',
        text: '#eceff4',
        muted: '#a5b1c2',
      },
    },
    css: buildPresetCss(
      {
        primary: {
          50: '#f2f6fa',
          100: '#e2ebf3',
          200: '#c7d8e8',
          300: '#9ebad5',
          400: '#7196bc',
          500: '#4c6b94',
          600: '#3f5a7e',
          700: '#344a67',
          800: '#2a3c54',
          900: '#213042',
          950: '#16202c',
        },
        light: nordNeutrals,
        dark: invertScale(nordNeutrals),
        canvas: '#f5f7fa',
        text: '#2e3440',
        muted: '#5b667a',
        subtle: '#eceff4',
        border: '#d8dee9',
        legacyPrimaryRgb: '76 107 148',
        legacyBgRgb: '245 247 250',
        legacyFgRgb: '46 52 64',
      },
      {
        primary: {
          50: '#26343d',
          100: '#2d414d',
          200: '#395566',
          300: '#4a6e82',
          400: '#6494aa',
          500: '#88c0d0',
          600: '#9fd0de',
          700: '#b8dfea',
          800: '#d2edf5',
          900: '#e8f6fa',
          950: '#f4fbfd',
        },
        light: invertScale(nordNeutrals),
        dark: nordNeutrals,
        canvas: '#242933',
        text: '#eceff4',
        muted: '#a5b1c2',
        subtle: '#2e3440',
        border: '#3b4252',
        legacyPrimaryRgb: '136 192 208',
        legacyBgRgb: '36 41 51',
        legacyFgRgb: '236 239 244',
        legacyGrayRgb: '59 66 82',
      },
    ),
  },
  {
    id: 'catppuccin',
    nameKey: 'theme_preset_catppuccin_name',
    descriptionKey: 'theme_preset_catppuccin_description',
    preview: {
      light: {
        bg: '#eff1f5',
        surface: '#e6e9ef',
        border: '#ccd0da',
        primary: '#7c3aed',
        text: '#4c4f69',
        muted: '#6c6f85',
      },
      dark: {
        bg: '#1e1e2e',
        surface: '#181825',
        border: '#313244',
        primary: '#cba6f7',
        text: '#cdd6f4',
        muted: '#a6adc8',
      },
    },
    css: buildPresetCss(
      {
        primary: {
          50: '#f5f0ff',
          100: '#ece0ff',
          200: '#d8c2ff',
          300: '#bd96ff',
          400: '#9f66fa',
          500: '#7c3aed',
          600: '#6a28d9',
          700: '#581fb8',
          800: '#481a96',
          900: '#391578',
          950: '#240c4f',
        },
        light: catppuccinNeutrals,
        dark: invertScale(catppuccinNeutrals),
        canvas: '#eff1f5',
        text: '#4c4f69',
        muted: '#6c6f85',
        subtle: '#e6e9ef',
        border: '#ccd0da',
        legacyPrimaryRgb: '124 58 237',
        legacyBgRgb: '239 241 245',
        legacyFgRgb: '76 79 105',
      },
      {
        primary: {
          50: '#272038',
          100: '#34294c',
          200: '#47376b',
          300: '#624b94',
          400: '#9272cc',
          500: '#cba6f7',
          600: '#d8bbf9',
          700: '#e4cffb',
          800: '#efe2fd',
          900: '#f7f1fe',
          950: '#fcf9ff',
        },
        light: invertScale(catppuccinNeutrals),
        dark: catppuccinNeutrals,
        canvas: '#1e1e2e',
        text: '#cdd6f4',
        muted: '#a6adc8',
        subtle: '#181825',
        border: '#313244',
        legacyPrimaryRgb: '203 166 247',
        legacyBgRgb: '30 30 46',
        legacyFgRgb: '205 214 244',
        legacyGrayRgb: '49 50 68',
      },
    ),
  },
  {
    id: 'forest-moss',
    nameKey: 'theme_preset_forest_moss_name',
    descriptionKey: 'theme_preset_forest_moss_description',
    preview: {
      light: {
        bg: '#f6f9f7',
        surface: '#ebf2ee',
        border: '#bfd4c8',
        primary: '#059669',
        text: '#13201b',
        muted: '#465e52',
      },
      dark: {
        bg: '#0c1411',
        surface: '#13201b',
        border: '#1f332a',
        primary: '#34d399',
        text: '#e2ece8',
        muted: '#8ea89a',
      },
    },
    css: buildPresetCss(
      {
        primary: {
          50: '#ecfdf5',
          100: '#d1fae5',
          200: '#a7f3d0',
          300: '#6ee7b7',
          400: '#34d399',
          500: '#059669',
          600: '#047857',
          700: '#065f46',
          800: '#064e3b',
          900: '#053b2d',
          950: '#02261d',
        },
        light: forestNeutrals,
        dark: invertScale(forestNeutrals),
        canvas: '#f6f9f7',
        text: '#13201b',
        muted: '#465e52',
        subtle: '#ebf2ee',
        border: '#bfd4c8',
        legacyPrimaryRgb: '5 150 105',
        legacyBgRgb: '246 249 247',
        legacyFgRgb: '19 32 27',
      },
      {
        primary: {
          50: '#0a2219',
          100: '#0f3325',
          200: '#144733',
          300: '#1b6447',
          400: '#249468',
          500: '#34d399',
          600: '#6ee7b7',
          700: '#a7f3d0',
          800: '#d1fae5',
          900: '#ecfdf5',
          950: '#f5fef9',
        },
        light: invertScale(forestNeutrals),
        dark: forestNeutrals,
        canvas: '#0c1411',
        text: '#e2ece8',
        muted: '#8ea89a',
        subtle: '#13201b',
        border: '#1f332a',
        legacyPrimaryRgb: '52 211 153',
        legacyBgRgb: '12 20 17',
        legacyFgRgb: '226 236 232',
        legacyGrayRgb: '28 45 38',
      },
    ),
  },
  {
    id: 'amber-noir',
    nameKey: 'theme_preset_amber_noir_name',
    descriptionKey: 'theme_preset_amber_noir_description',
    preview: {
      light: {
        bg: '#faf8f5',
        surface: '#f3efe9',
        border: '#d4c9ba',
        primary: '#b45309',
        text: '#1c1917',
        muted: '#5c544b',
      },
      dark: {
        bg: '#110f0d',
        surface: '#1c1917',
        border: '#2d2824',
        primary: '#fbbf24',
        text: '#f5efe6',
        muted: '#a89d8e',
      },
    },
    css: buildPresetCss(
      {
        primary: {
          50: '#fffbeb',
          100: '#fef3c7',
          200: '#fde68a',
          300: '#fcd34d',
          400: '#f59e0b',
          500: '#b45309',
          600: '#92400e',
          700: '#78350f',
          800: '#5f290c',
          900: '#451a03',
          950: '#2d1002',
        },
        light: amberNeutrals,
        dark: invertScale(amberNeutrals),
        canvas: '#faf8f5',
        text: '#1c1917',
        muted: '#5c544b',
        subtle: '#f3efe9',
        border: '#d4c9ba',
        legacyPrimaryRgb: '180 83 9',
        legacyBgRgb: '250 248 245',
        legacyFgRgb: '28 25 23',
      },
      {
        primary: {
          50: '#281d0a',
          100: '#3c2a0c',
          200: '#573c10',
          300: '#7a5514',
          400: '#b8821b',
          500: '#fbbf24',
          600: '#fcd34d',
          700: '#fde68a',
          800: '#fef3c7',
          900: '#fffbeb',
          950: '#fffdf5',
        },
        light: invertScale(amberNeutrals),
        dark: amberNeutrals,
        canvas: '#110f0d',
        text: '#f5efe6',
        muted: '#a89d8e',
        subtle: '#1c1917',
        border: '#2d2824',
        legacyPrimaryRgb: '251 191 36',
        legacyBgRgb: '17 15 13',
        legacyFgRgb: '245 239 230',
        legacyGrayRgb: '45 40 36',
      },
    ),
  },
  {
    id: 'lumina-studio',
    nameKey: 'theme_preset_lumina_studio_name',
    descriptionKey: 'theme_preset_lumina_studio_description',
    uiStyle: 'studio',
    preview: {
      light: {
        bg: '#f5f2ec',
        surface: '#ffffff',
        border: '#ddd6ca',
        primary: '#b94020',
        text: '#1c1916',
        muted: '#635b52',
      },
      dark: {
        bg: '#111114',
        surface: '#1a1a1f',
        border: '#282830',
        primary: '#f27452',
        text: '#f4f1eb',
        muted: '#9c958c',
      },
    },
    css: buildPresetCss(
      {
        primary: {
          50: '#fff5f1',
          100: '#ffe6dc',
          200: '#ffcbb8',
          300: '#fca589',
          400: '#e8724f',
          500: '#b94020',
          600: '#9e3418',
          700: '#822a13',
          800: '#682210',
          900: '#521c0e',
          950: '#300e06',
        },
        light: studioLightNeutrals,
        dark: invertScale(studioLightNeutrals),
        canvas: '#f5f2ec',
        text: '#1c1916',
        muted: '#635b52',
        subtle: '#ece7de',
        border: '#ddd6ca',
        legacyPrimaryRgb: '185 64 32',
        legacyBgRgb: '245 242 236',
        legacyFgRgb: '28 25 22',
      },
      {
        primary: {
          50: '#2b140e',
          100: '#421d13',
          200: '#632b1c',
          300: '#8f3e28',
          400: '#c95738',
          500: '#f27452',
          600: '#f69378',
          700: '#fab39f',
          800: '#fcd2c5',
          900: '#feebe5',
          950: '#fff6f3',
        },
        light: studioDarkNeutrals,
        dark: invertScale(studioDarkNeutrals),
        canvas: '#111114',
        text: '#f4f1eb',
        muted: '#9c958c',
        subtle: '#18181d',
        border: '#282830',
        legacyPrimaryRgb: '242 116 82',
        legacyBgRgb: '17 17 20',
        legacyFgRgb: '244 241 235',
        legacyGrayRgb: '26 26 31',
      },
    ),
  },
];

export const PRESET_THEME_MAP: Record<string, PresetTheme> = Object.fromEntries(
  PRESET_THEMES.map((theme) => [theme.id, theme]),
);

export const getPresetTheme = (id: string | null | undefined): PresetTheme => {
  if (id && Object.hasOwn(PRESET_THEME_MAP, id)) {
    return PRESET_THEME_MAP[id];
  }
  return PRESET_THEMES[0];
};

export const isPresetThemeId = (id: string): id is PresetThemeId => Object.hasOwn(PRESET_THEME_MAP, id);

export const CUSTOM_THEME_STARTER_CSS = `:root,
:root.light {
  --immich-ui-primary-500: #0284c7;
  --immich-ui-primary-600: #0369a1;
  --immich-ui-light: #ffffff;
  --immich-ui-dark: #18181b;
  --immich-ui-muted: #71717a;
  --immich-ui-gray: #f4f4f5;
  --immich-ui-default-border: #e4e4e7;
  --immich-primary: 2 132 199;
  --immich-bg: 255 255 255;
  --immich-fg: 24 24 27;
}

:root.dark {
  --immich-ui-primary-500: #38bdf8;
  --immich-ui-primary-600: #7dd3fc;
  --immich-ui-light: #090d16;
  --immich-ui-dark: #e2e8f0;
  --immich-ui-muted: #94a3b8;
  --immich-ui-gray: #111827;
  --immich-ui-default-border: #1e293b;
  --immich-dark-primary: 56 189 248;
  --immich-dark-bg: 9 13 22;
  --immich-dark-fg: 226 232 240;
  --immich-dark-gray: 23 33 54;
}

html.light,
html.dark {
  background-color: var(--immich-ui-light);
}`;
