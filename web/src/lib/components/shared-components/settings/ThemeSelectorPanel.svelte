<script lang="ts">
  import ThemePresetGrid from '#lib/components/shared-components/settings/ThemePresetGrid.svelte';
  import { themePresetManager } from '#lib/managers/theme-preset-manager.svelte.ts';
  import CustomThemeEditorModal from '#lib/modals/CustomThemeEditorModal.svelte';
  import { getCssByteLength, serializeThemeAsJson, slugifyThemeFileName } from '#lib/themes/parser.ts';
  import type { CustomTheme, PresetThemeId } from '#lib/themes/presets.ts';
  import { getByteUnitString } from '#lib/utils/byte-units.ts';
  import {
    Alert,
    Button,
    Icon,
    IconButton,
    Text,
    Theme,
    ThemePreference,
    modalManager,
    themeManager,
    toastManager,
  } from '@immich/ui';
  import {
    mdiCheckCircle,
    mdiCodeBraces,
    mdiDeleteOutline,
    mdiDownloadOutline,
    mdiFileCodeOutline,
    mdiFileUploadOutline,
    mdiPencilOutline,
    mdiRestore,
    mdiWeatherNight,
    mdiWhiteBalanceSunny,
  } from '@mdi/js';
  import { t } from 'svelte-i18n';

  let fileInput = $state<HTMLInputElement>();
  let isDraggingFile = $state(false);

  const allowUserThemes = $derived(themePresetManager.allowUserThemes);
  const effectiveThemeId = $derived(themePresetManager.effectiveThemeId);
  const serverDefaultPreset = $derived(themePresetManager.serverPolicy.preset);
  const maxCustomThemes = $derived(themePresetManager.serverPolicy.maxCustomThemesPerUser);
  const customThemes = $derived(themePresetManager.customThemes);
  const isAtLimit = $derived(themePresetManager.isAtCustomThemeLimit);

  const handleSelectPreset = (id: PresetThemeId) => {
    themePresetManager.selectPreset(id);
  };

  const handleOpenEditor = (theme?: CustomTheme) => {
    if (!theme && isAtLimit) {
      toastManager.warning($t('theme_custom_limit_reached', { values: { max: maxCustomThemes } }));
      return;
    }
    void modalManager.show(CustomThemeEditorModal, { theme });
  };

  const handleQuickFileUpload = async (file: File) => {
    try {
      const created = await themePresetManager.importThemeFile(file, true);
      toastManager.success($t('theme_custom_created', { values: { name: created.name } }));
    } catch (error) {
      toastManager.danger(error instanceof Error ? error.message : $t('theme_file_import_error'));
    }
  };

  const handleFileInputChange = async (event: Event) => {
    const target = event.currentTarget as HTMLInputElement;
    const file = target.files?.[0];
    target.value = '';
    if (file) {
      await handleQuickFileUpload(file);
    }
  };

  const handleDrop = async (event: DragEvent) => {
    event.preventDefault();
    isDraggingFile = false;
    if (!allowUserThemes) {
      return;
    }
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      await handleQuickFileUpload(file);
    }
  };

  const triggerDownload = (content: string, filename: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCss = (theme: CustomTheme) => {
    triggerDownload(theme.css, `${slugifyThemeFileName(theme.name)}.css`, 'text/css;charset=utf-8');
  };

  const handleExportJson = (theme: CustomTheme) => {
    triggerDownload(
      serializeThemeAsJson(theme),
      `${slugifyThemeFileName(theme.name)}.json`,
      'application/json;charset=utf-8',
    );
  };

  const handleDelete = (theme: CustomTheme) => {
    themePresetManager.deleteCustomTheme(theme.id);
    toastManager.info($t('theme_custom_deleted', { values: { name: theme.name } }));
  };

  const handleModePreview = (mode: ThemePreference.Light | ThemePreference.Dark) => {
    themeManager.setPreference(mode);
  };
</script>

<div class="flex flex-col gap-5 rounded-xl border border-light-200 bg-subtle/40 p-4">
  <div class="flex flex-wrap items-start justify-between gap-3">
    <div class="flex flex-col gap-0.5">
      <Text fontWeight="semi-bold">{$t('theme_presets_title')}</Text>
      <Text size="small" color="muted">{$t('theme_presets_description')}</Text>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <div class="inline-flex rounded-lg border border-light-200 bg-light p-0.5" role="group" aria-label={$t('theme')}>
        <button
          type="button"
          aria-pressed={themeManager.value === Theme.Light}
          onclick={() => handleModePreview(ThemePreference.Light)}
          class={[
            'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
            themeManager.value === Theme.Light ? 'bg-subtle text-primary' : 'text-muted hover:text-dark',
          ]}
        >
          <Icon icon={mdiWhiteBalanceSunny} size="14" aria-hidden="true" />
          <span>{$t('light')}</span>
        </button>
        <button
          type="button"
          aria-pressed={themeManager.value === Theme.Dark}
          onclick={() => handleModePreview(ThemePreference.Dark)}
          class={[
            'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
            themeManager.value === Theme.Dark ? 'bg-subtle text-primary' : 'text-muted hover:text-dark',
          ]}
        >
          <Icon icon={mdiWeatherNight} size="14" aria-hidden="true" />
          <span>{$t('dark')}</span>
        </button>
      </div>

      {#if allowUserThemes && effectiveThemeId !== 'default'}
        <Button
          type="button"
          variant="ghost"
          size="small"
          color="secondary"
          leadingIcon={mdiRestore}
          onclick={() => themePresetManager.resetToDefault()}
        >
          {$t('reset_to_default')}
        </Button>
      {/if}
    </div>
  </div>

  {#if !allowUserThemes}
    <Alert color="info" title={$t('theme_user_themes_disabled_title')}>
      {$t('theme_user_themes_disabled_description')}
    </Alert>
  {/if}

  <ThemePresetGrid
    selectedId={effectiveThemeId}
    serverDefaultId={serverDefaultPreset}
    disabled={!allowUserThemes}
    onSelect={handleSelectPreset}
  />

  {#if allowUserThemes}
    <div class="flex flex-col gap-3 border-t border-light-200 pt-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <Text fontWeight="semi-bold">{$t('theme_custom_themes_title')}</Text>
          <span class="rounded-full bg-light-200 px-2 py-0.5 font-mono text-xs text-muted">
            {#if maxCustomThemes > 0}
              {customThemes.length} / {maxCustomThemes}
            {:else}
              {customThemes.length}
            {/if}
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <input
            bind:this={fileInput}
            type="file"
            accept=".css,.json,text/css,application/json"
            class="hidden"
            onchange={handleFileInputChange}
          />
          <Button
            type="button"
            size="small"
            color="secondary"
            variant="outline"
            leadingIcon={mdiFileUploadOutline}
            disabled={isAtLimit}
            onclick={() => fileInput?.click()}
          >
            {$t('theme_upload_file_button')}
          </Button>
          <Button
            type="button"
            size="small"
            color="primary"
            leadingIcon={mdiCodeBraces}
            disabled={isAtLimit}
            onclick={() => handleOpenEditor()}
          >
            {$t('theme_write_css_button')}
          </Button>
        </div>
      </div>

      <div
        role="region"
        aria-label={$t('theme_custom_themes_title')}
        ondragover={(event) => {
          event.preventDefault();
          isDraggingFile = true;
        }}
        ondragleave={() => (isDraggingFile = false)}
        ondrop={handleDrop}
        class={[
          'rounded-xl transition-colors',
          isDraggingFile && 'bg-primary/5 ring-2 ring-primary ring-offset-2 ring-offset-light',
        ]}
      >
        {#if customThemes.length === 0}
          <div
            class="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-light-300 bg-light/60 px-4 py-6 text-center"
          >
            <Icon icon={mdiFileCodeOutline} size="28" class="text-muted" aria-hidden="true" />
            <Text size="small" fontWeight="medium">{$t('theme_custom_empty_title')}</Text>
            <Text size="tiny" color="muted">{$t('theme_custom_empty_description')}</Text>
          </div>
        {:else}
          <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {#each customThemes as theme (theme.id)}
              {const isActive = $derived(effectiveThemeId === `custom:${theme.id}`)}
              {const byteSize = $derived(getByteUnitString(getCssByteLength(theme.css)))}
              <div
                class={[
                  'flex flex-col justify-between gap-2 rounded-xl border p-3 transition-all',
                  isActive
                    ? 'border-primary bg-light ring-1 ring-primary'
                    : 'border-light-200 bg-light hover:border-primary/50',
                ]}
              >
                <button
                  type="button"
                  aria-pressed={isActive}
                  onclick={() => themePresetManager.selectCustomTheme(theme.id)}
                  class="flex w-full items-start justify-between gap-2 text-start focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none"
                >
                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span class="truncate text-sm font-semibold text-dark">{theme.name}</span>
                      <span class="rounded-full bg-subtle px-2 py-0.5 text-[10px] font-medium text-muted">
                        {theme.source === 'file'
                          ? (theme.fileName ?? $t('theme_source_file'))
                          : $t('theme_source_code')}
                      </span>
                    </div>
                    {#if theme.description}
                      <p class="mt-0.5 line-clamp-2 text-xs text-muted">{theme.description}</p>
                    {/if}
                  </div>

                  {#if isActive}
                    <Icon icon={mdiCheckCircle} size="18" class="shrink-0 text-primary" aria-hidden="true" />
                  {/if}
                </button>

                <div class="flex items-center justify-between gap-2 border-t border-light-200/70 pt-2">
                  <span class="font-mono text-[11px] text-muted">{byteSize}</span>
                  <div class="flex items-center gap-1">
                    <IconButton
                      icon={mdiPencilOutline}
                      aria-label={$t('edit')}
                      title={$t('edit')}
                      size="small"
                      variant="ghost"
                      color="secondary"
                      onclick={() => handleOpenEditor(theme)}
                    />
                    <IconButton
                      icon={mdiDownloadOutline}
                      aria-label={$t('theme_export_css')}
                      title={$t('theme_export_css')}
                      size="small"
                      variant="ghost"
                      color="secondary"
                      onclick={() => handleExportCss(theme)}
                    />
                    <Button
                      type="button"
                      size="tiny"
                      variant="ghost"
                      color="secondary"
                      onclick={() => handleExportJson(theme)}
                    >
                      JSON
                    </Button>
                    <IconButton
                      icon={mdiDeleteOutline}
                      aria-label={$t('delete')}
                      title={$t('delete')}
                      size="small"
                      variant="ghost"
                      color="danger"
                      onclick={() => handleDelete(theme)}
                    />
                  </div>
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </div>

      <Text size="tiny" color="muted">{$t('theme_recovery_hint')}</Text>
    </div>
  {/if}
</div>
