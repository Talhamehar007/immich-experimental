<script lang="ts">
  import { PRESET_THEMES, type PresetTheme, type PresetThemeId } from '#lib/themes/presets.ts';
  import { Icon, Theme, themeManager } from '@immich/ui';
  import { mdiCheckCircle } from '@mdi/js';
  import { t } from 'svelte-i18n';

  interface Props {
    selectedId: string;
    serverDefaultId?: string;
    disabled?: boolean;
    onSelect: (id: PresetThemeId) => void;
  }

  let { selectedId, serverDefaultId, disabled = false, onSelect }: Props = $props();

  const isDark = $derived(themeManager.value === Theme.Dark);

  const getPalette = (preset: PresetTheme) => (isDark ? preset.preview.dark : preset.preview.light);
</script>

<div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" role="group" aria-label={$t('theme_presets_title')}>
  {#each PRESET_THEMES as preset (preset.id)}
    {const palette = $derived(getPalette(preset))}
    {const isSelected = $derived(selectedId === preset.id)}
    {const isServerDefault = $derived(serverDefaultId === preset.id && serverDefaultId !== 'default')}
    {const isStudio = $derived(preset.uiStyle === 'studio')}
    <button
      type="button"
      {disabled}
      aria-pressed={isSelected}
      onclick={() => onSelect(preset.id)}
      class={[
        'group relative flex flex-col overflow-hidden rounded-xl border text-start transition-all focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none',
        isSelected
          ? 'border-primary bg-subtle ring-1 ring-primary'
          : 'border-light-200 bg-light hover:border-primary/60 hover:bg-subtle/60',
        disabled && 'cursor-not-allowed opacity-60',
      ]}
    >
      <div
        class="flex h-20 w-full gap-1.5 border-b p-2"
        style:background-color={palette.bg}
        style:border-color={palette.border}
        aria-hidden="true"
      >
        <div
          class={['flex w-8 shrink-0 flex-col gap-1.5 p-1.5', isStudio ? 'rounded-xl shadow-xs' : 'rounded-md']}
          style:background-color={palette.surface}
          style:border={`1px solid ${palette.border}`}
        >
          <div class="h-1.5 w-full rounded-full" style:background-color={palette.primary}></div>
          <div class="h-1 w-3/4 rounded-full opacity-50" style:background-color={palette.muted}></div>
          <div class="h-1 w-2/3 rounded-full opacity-35" style:background-color={palette.muted}></div>
        </div>
        <div class="flex min-w-0 flex-1 flex-col gap-1.5">
          <div
            class={['flex items-center justify-between gap-1', isStudio && 'rounded-full px-1.5 py-0.5']}
            style:background-color={isStudio ? palette.surface : undefined}
            style:border={isStudio ? `1px solid ${palette.border}` : undefined}
          >
            <div class="h-2 w-12 rounded-full opacity-80" style:background-color={palette.text}></div>
            <div class="h-3 w-7 rounded-full" style:background-color={palette.primary}></div>
          </div>
          <div class={['grid flex-1 grid-cols-3', isStudio ? 'gap-1.5' : 'gap-1']}>
            <div
              class={isStudio ? 'rounded-lg shadow-xs' : 'rounded-sm'}
              style:background-color={palette.surface}
              style:border={`1px solid ${palette.border}`}
            ></div>
            <div
              class={isStudio ? 'rounded-lg shadow-xs' : 'rounded-sm'}
              style:background-color={palette.surface}
              style:border={`1px solid ${palette.border}`}
            ></div>
            <div
              class={[isStudio ? 'rounded-lg' : 'rounded-sm', 'opacity-30']}
              style:background-color={palette.primary}
            ></div>
          </div>
        </div>
      </div>

      <div class="flex flex-1 flex-col justify-between gap-2 p-3">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-sm font-semibold text-dark">{$t(preset.nameKey)}</span>
              {#if isStudio}
                <span class="rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                  {$t('theme_full_ui_badge')}
                </span>
              {/if}
              {#if isServerDefault}
                <span class="rounded-full bg-light-200 px-1.5 py-0.5 text-[10px] font-medium text-muted">
                  {$t('theme_server_default_badge')}
                </span>
              {/if}
            </div>
            <p class="mt-0.5 line-clamp-2 text-xs text-muted">{$t(preset.descriptionKey)}</p>
          </div>

          {#if isSelected}
            <Icon icon={mdiCheckCircle} size="18" class="shrink-0 text-primary" aria-hidden="true" />
          {/if}
        </div>

        <div class="flex items-center gap-1.5" aria-hidden="true">
          <span
            class="size-3.5 rounded-full border"
            style:background-color={palette.bg}
            style:border-color={palette.border}
          ></span>
          <span
            class="size-3.5 rounded-full border"
            style:background-color={palette.surface}
            style:border-color={palette.border}
          ></span>
          <span
            class="size-3.5 rounded-full border"
            style:background-color={palette.primary}
            style:border-color={palette.border}
          ></span>
          <span
            class="size-3.5 rounded-full border"
            style:background-color={palette.text}
            style:border-color={palette.border}
          ></span>
        </div>
      </div>
    </button>
  {/each}
</div>
