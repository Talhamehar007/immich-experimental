<script lang="ts">
  import { themePresetManager } from '#lib/managers/theme-preset-manager.svelte.ts';
  import { getCssByteLength, parseThemeFileContent, validateCustomThemeCss } from '#lib/themes/parser.ts';
  import { CUSTOM_THEME_STARTER_CSS, type CustomTheme, type CustomThemeSource } from '#lib/themes/presets.ts';
  import { getByteUnitString } from '#lib/utils/byte-units.ts';
  import { Button, Field, FormModal, Icon, Input, Switch, Text, toastManager } from '@immich/ui';
  import { mdiAutoFix, mdiCodeBraces, mdiFileUploadOutline, mdiPaletteOutline } from '@mdi/js';
  import { onDestroy } from 'svelte';
  import { t } from 'svelte-i18n';

  type TabMode = 'code' | 'file';

  type Props = {
    theme?: CustomTheme;
    initialTab?: TabMode;
    onClose: () => void;
  };

  let { theme, initialTab = 'code', onClose }: Props = $props();

  let activeTab = $state<TabMode>(initialTab);
  let name = $state(theme?.name ?? '');
  let description = $state(theme?.description ?? '');
  let css = $state(theme?.css ?? '');
  let source = $state<CustomThemeSource>(theme?.source ?? (initialTab === 'file' ? 'file' : 'code'));
  let fileName = $state<string | undefined>(theme?.fileName);
  let livePreview = $state(false);
  let isDragging = $state(false);
  let errorMessage = $state('');
  let fileInput = $state<HTMLInputElement>();

  const maxBytes = $derived(themePresetManager.serverPolicy.maxCustomCssBytes);
  const currentBytes = $derived(getCssByteLength(css.trim()));
  const isOverLimit = $derived(maxBytes > 0 && currentBytes > maxBytes);
  const isEdit = $derived(Boolean(theme));

  $effect(() => {
    if (!livePreview || isOverLimit) {
      themePresetManager.setLivePreview(null);
      return;
    }
    const nextCss = css;
    const timer = setTimeout(() => {
      themePresetManager.setLivePreview(nextCss);
    }, 200);
    return () => clearTimeout(timer);
  });

  onDestroy(() => {
    themePresetManager.setLivePreview(null);
  });

  const handleClose = () => {
    themePresetManager.setLivePreview(null);
    onClose();
  };

  const handleInsertTemplate = () => {
    css = CUSTOM_THEME_STARTER_CSS;
    errorMessage = '';
  };

  const handleFile = async (file: File) => {
    errorMessage = '';
    try {
      const content = await file.text();
      const parsed = parseThemeFileContent(file.name, content, maxBytes);
      if (!name.trim()) {
        name = parsed.name;
      }
      if (!description.trim() && parsed.description) {
        description = parsed.description;
      }
      css = parsed.css;
      source = 'file';
      fileName = parsed.fileName;
      activeTab = 'code';
      toastManager.info($t('theme_file_loaded', { values: { fileName: parsed.fileName } }));
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : $t('theme_file_import_error');
    }
  };

  const handleFileInputChange = async (event: Event) => {
    const target = event.currentTarget as HTMLInputElement;
    const file = target.files?.[0];
    target.value = '';
    if (file) {
      await handleFile(file);
    }
  };

  const handleDrop = async (event: DragEvent) => {
    event.preventDefault();
    isDragging = false;
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      await handleFile(file);
    }
  };

  const onSubmit = () => {
    errorMessage = '';
    if (!name.trim()) {
      errorMessage = $t('theme_name_required');
      return;
    }

    const validation = validateCustomThemeCss(css, maxBytes);
    if (!validation.valid) {
      errorMessage = validation.error ?? $t('theme_css_required');
      return;
    }

    try {
      if (theme) {
        themePresetManager.updateCustomTheme(theme.id, {
          name,
          description,
          css,
          source,
          fileName,
          activate: true,
        });
        toastManager.success($t('theme_custom_updated', { values: { name: name.trim() } }));
      } else {
        themePresetManager.addCustomTheme({
          name,
          description,
          css,
          source,
          fileName,
          activate: true,
        });
        toastManager.success($t('theme_custom_created', { values: { name: name.trim() } }));
      }
      onClose();
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : $t('theme_save_error');
    }
  };
</script>

<FormModal
  title={isEdit ? $t('theme_edit_custom_title') : $t('theme_add_custom_title')}
  icon={mdiPaletteOutline}
  onClose={handleClose}
  {onSubmit}
  submitText={isEdit ? $t('save') : $t('theme_save_and_apply')}
  size="large"
>
  <div class="flex flex-col gap-4">
    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Field label={$t('name')} required>
        <Input bind:value={name} placeholder={$t('theme_name_placeholder')} maxlength={64} />
      </Field>

      <Field label={$t('description')}>
        <Input bind:value={description} placeholder={$t('theme_description_placeholder')} maxlength={160} />
      </Field>
    </div>

    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-light-200 pb-2">
      <div class="inline-flex rounded-lg bg-subtle p-1" role="tablist" aria-label={$t('theme_input_mode')}>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'code'}
          onclick={() => (activeTab = 'code')}
          class={[
            'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
            activeTab === 'code' ? 'bg-light text-primary shadow-xs' : 'text-muted hover:text-dark',
          ]}
        >
          <Icon icon={mdiCodeBraces} size="16" aria-hidden="true" />
          <span>{$t('theme_tab_raw_css')}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'file'}
          onclick={() => (activeTab = 'file')}
          class={[
            'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
            activeTab === 'file' ? 'bg-light text-primary shadow-xs' : 'text-muted hover:text-dark',
          ]}
        >
          <Icon icon={mdiFileUploadOutline} size="16" aria-hidden="true" />
          <span>{$t('theme_tab_upload_file')}</span>
        </button>
      </div>

      <div class="flex items-center gap-3">
        {#if activeTab === 'code'}
          <Button
            type="button"
            variant="ghost"
            size="small"
            color="secondary"
            leadingIcon={mdiAutoFix}
            onclick={handleInsertTemplate}
          >
            {$t('theme_insert_starter_template')}
          </Button>
        {/if}

        <label class="flex cursor-pointer items-center gap-2 text-xs font-medium text-dark">
          <Switch bind:checked={livePreview} />
          <span>{$t('theme_live_preview')}</span>
        </label>
      </div>
    </div>

    {#if activeTab === 'file'}
      <div
        role="region"
        aria-label={$t('theme_upload_dropzone_label')}
        ondragover={(event) => {
          event.preventDefault();
          isDragging = true;
        }}
        ondragleave={() => (isDragging = false)}
        ondrop={handleDrop}
        class={[
          'flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-8 text-center transition-colors',
          isDragging ? 'border-primary bg-primary/5' : 'border-light-300 bg-subtle/40',
        ]}
      >
        <Icon icon={mdiFileUploadOutline} size="36" class="text-primary" aria-hidden="true" />
        <div class="flex flex-col gap-1">
          <Text fontWeight="semi-bold">{$t('theme_upload_dropzone_title')}</Text>
          <Text size="small" color="muted">{$t('theme_upload_dropzone_description')}</Text>
        </div>

        <input
          bind:this={fileInput}
          type="file"
          accept=".css,.json,text/css,application/json"
          class="hidden"
          onchange={handleFileInputChange}
        />
        <Button type="button" size="small" color="primary" onclick={() => fileInput?.click()}>
          {$t('theme_choose_file')}
        </Button>

        {#if fileName}
          <Text size="small" color="muted">
            {$t('theme_loaded_file_indicator', { values: { fileName } })}
          </Text>
        {/if}
      </div>
    {:else}
      <div class="flex flex-col gap-1.5">
        <div class="flex items-center justify-between gap-2">
          <label for="custom-theme-css-input" class="text-xs font-medium text-dark">
            {$t('theme_raw_css_label')}
          </label>
          <span class={['font-mono text-xs', isOverLimit ? 'text-danger' : 'text-muted']}>
            {getByteUnitString(currentBytes)}
            {#if maxBytes > 0}
              / {getByteUnitString(maxBytes)}
            {/if}
          </span>
        </div>

        <textarea
          id="custom-theme-css-input"
          bind:value={css}
          rows={13}
          spellcheck="false"
          placeholder={CUSTOM_THEME_STARTER_CSS}
          class="immich-form-input font-mono text-xs/relaxed"></textarea>

        <Text size="tiny" color="muted">{$t('theme_raw_css_hint')}</Text>
      </div>
    {/if}

    {#if errorMessage}
      <div role="alert" class="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
        {errorMessage}
      </div>
    {/if}
  </div>
</FormModal>
