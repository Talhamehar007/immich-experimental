<script lang="ts">
  import SettingInputField from '#lib/components/shared-components/settings/SettingInputField.svelte';
  import SettingSourceHint from '#lib/components/shared-components/settings/SettingSourceHint.svelte';
  import SettingSwitch from '#lib/components/shared-components/settings/SettingSwitch.svelte';
  import SystemConfigButtonRow from '#lib/components/shared-components/settings/SystemConfigButtonRow.svelte';
  import ThemePresetGrid from '#lib/components/shared-components/settings/ThemePresetGrid.svelte';
  import { SettingInputFieldType } from '#lib/constants.ts';
  import { createPreloadedQuery } from '#lib/queries/client.ts';
  import { createAdminConfigField, getAdminConfigQuery } from '#lib/queries/config-admin.query.ts';
  import { parseThemeFileContent } from '#lib/themes/parser.ts';
  import { CUSTOM_THEME_STARTER_CSS, type PresetThemeId } from '#lib/themes/presets.ts';
  import { Button, toastManager } from '@immich/ui';
  import { mdiAutoFix, mdiFileUploadOutline } from '@mdi/js';
  import { cloneDeep } from 'lodash-es';
  import { t } from 'svelte-i18n';
  import { quintOut } from 'svelte/easing';
  import { fade, fly } from 'svelte/transition';
  import SettingTextarea from './SettingTextarea.svelte';

  const query = createPreloadedQuery(getAdminConfigQuery);
  const config = $derived(query.data);

  let configToEdit = $state(cloneDeep(config));
  let cssFileInput = $state<HTMLInputElement>();

  const presetField = createAdminConfigField(() => 'theme.preset');
  const customCssField = createAdminConfigField(() => 'theme.customCss');
  const isPresetEdited = $derived(configToEdit.theme.preset !== config.theme.preset);
  const isUserLimitsDisabled = $derived(!configToEdit.theme.allowUserThemes);

  const handleSelectPreset = (presetId: PresetThemeId) => {
    if (presetField.isLocked) {
      return;
    }
    configToEdit.theme.preset = presetId;
  };

  const handleUploadGlobalCss = async (event: Event) => {
    const target = event.currentTarget as HTMLInputElement;
    const file = target.files?.[0];
    target.value = '';
    if (!file) {
      return;
    }

    try {
      const content = await file.text();
      const parsed = parseThemeFileContent(file.name, content, 0);
      configToEdit.theme.customCss = parsed.css;
      toastManager.info($t('theme_file_loaded', { values: { fileName: parsed.fileName } }));
    } catch (error) {
      toastManager.danger(error instanceof Error ? error.message : $t('theme_file_import_error'));
    }
  };

  const handleInsertTemplate = () => {
    configToEdit.theme.customCss = configToEdit.theme.customCss.trim()
      ? `${configToEdit.theme.customCss.trim()}\n\n${CUSTOM_THEME_STARTER_CSS}`
      : CUSTOM_THEME_STARTER_CSS;
  };
</script>

<div>
  <div in:fade={{ duration: 500 }}>
    <form autocomplete="off" onsubmit={(event) => event.preventDefault()}>
      <div class="ms-4 mt-4 flex flex-col gap-5">
        <div class="flex flex-col gap-2">
          <div class="flex h-6.5 place-items-center gap-1">
            <span class="text-sm font-medium text-primary">{$t('admin.theme_default_preset')}</span>
            {#if isPresetEdited}
              <div
                transition:fly={{ x: 10, duration: 200, easing: quintOut }}
                class="rounded-full bg-orange-100 px-2 text-[10px] text-orange-900"
              >
                {$t('unsaved_change')}
              </div>
            {/if}
          </div>
          <p class="text-sm immich-form-label">{$t('admin.theme_default_preset_description')}</p>

          <ThemePresetGrid
            selectedId={configToEdit.theme.preset}
            disabled={presetField.isLocked}
            onSelect={handleSelectPreset}
          />
          <SettingSourceHint field={presetField.field} />
        </div>

        <SettingSwitch
          title={$t('admin.theme_allow_user_themes')}
          subtitle={$t('admin.theme_allow_user_themes_description')}
          key="theme.allowUserThemes"
          checked={configToEdit.theme.allowUserThemes}
          onToggle={(isChecked) => (configToEdit.theme.allowUserThemes = isChecked)}
          isEdited={configToEdit.theme.allowUserThemes !== config.theme.allowUserThemes}
        />

        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <SettingInputField
            inputType={SettingInputFieldType.NUMBER}
            label={$t('admin.theme_max_custom_themes')}
            description={$t('admin.theme_max_custom_themes_description')}
            key="theme.maxCustomThemesPerUser"
            bind:value={configToEdit.theme.maxCustomThemesPerUser}
            required={true}
            disabled={isUserLimitsDisabled}
            isEdited={configToEdit.theme.maxCustomThemesPerUser !== config.theme.maxCustomThemesPerUser}
          />

          <SettingInputField
            inputType={SettingInputFieldType.NUMBER}
            label={$t('admin.theme_max_custom_css_bytes')}
            description={$t('admin.theme_max_custom_css_bytes_description')}
            key="theme.maxCustomCssBytes"
            bind:value={configToEdit.theme.maxCustomCssBytes}
            required={true}
            disabled={isUserLimitsDisabled}
            isEdited={configToEdit.theme.maxCustomCssBytes !== config.theme.maxCustomCssBytes}
          />
        </div>

        <div class="flex flex-col gap-2">
          <div class="flex flex-wrap items-center justify-end gap-2">
            <input
              bind:this={cssFileInput}
              type="file"
              accept=".css,.json,text/css,application/json"
              class="hidden"
              onchange={handleUploadGlobalCss}
            />
            <Button
              type="button"
              size="small"
              color="secondary"
              variant="outline"
              leadingIcon={mdiFileUploadOutline}
              disabled={customCssField.isLocked}
              onclick={() => cssFileInput?.click()}
            >
              {$t('theme_upload_file_button')}
            </Button>
            <Button
              type="button"
              size="small"
              color="secondary"
              variant="ghost"
              leadingIcon={mdiAutoFix}
              disabled={customCssField.isLocked}
              onclick={handleInsertTemplate}
            >
              {$t('theme_insert_starter_template')}
            </Button>
          </div>

          <SettingTextarea
            label={$t('admin.theme_custom_css_settings')}
            description={$t('admin.theme_custom_css_settings_description')}
            key="theme.customCss"
            bind:value={configToEdit.theme.customCss}
            isEdited={configToEdit.theme.customCss !== config.theme.customCss}
          />
        </div>

        <SystemConfigButtonRow bind:configToEdit keys={['theme']} />
      </div>
    </form>
  </div>
</div>
