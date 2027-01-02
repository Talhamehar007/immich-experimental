<script lang="ts">
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { sensitiveAssetsManager } from '#lib/managers/sensitive-assets-manager.svelte.ts';
  import { getAssetSensitivity, type AssetResponseDto, type AssetSensitivityResponseDto } from '@immich/sdk';
  import { Icon, Text, toastManager } from '@immich/ui';
  import { mdiCreation, mdiEyeOffOutline, mdiEyeOutline, mdiLockOutline } from '@mdi/js';
  import { t } from 'svelte-i18n';

  interface Props {
    asset: AssetResponseDto;
    isOwner: boolean;
  }

  let { asset, isOwner }: Props = $props();

  let detail = $state<AssetSensitivityResponseDto | null>(null);
  let isSaving = $state(false);

  const isSensitive = $derived(sensitiveAssetsManager.isSensitive(asset.id));

  $effect(() => {
    const assetId = asset.id;
    const sensitiveFlag = isSensitive;
    void sensitiveFlag;

    if (!isOwner || authManager.isSharedLink) {
      detail = null;
      return;
    }

    let cancelled = false;
    void getAssetSensitivity({ id: assetId })
      .then((result) => {
        if (!cancelled) {
          detail = result;
        }
      })
      .catch(() => {
        if (!cancelled) {
          detail = null;
        }
      });

    return () => {
      cancelled = true;
    };
  });

  const handleToggle = async () => {
    if (isSaving) {
      return;
    }
    isSaving = true;
    try {
      const updated = await sensitiveAssetsManager.toggle(asset.id);
      detail = updated;
      toastManager.info(updated.isSensitive ? $t('sensitive_thumbnail_enabled') : $t('sensitive_thumbnail_disabled'));
    } catch {
      toastManager.danger($t('errors.cant_apply_changes'));
    } finally {
      isSaving = false;
    }
  };
</script>

{#if isOwner && !authManager.isSharedLink}
  <section class="mt-2 px-6 pt-2 pb-4">
    <div class="mb-2 flex items-center justify-between">
      <Text size="small" color="muted">{$t('sensitive_privacy_section')}</Text>
      <span class="inline-flex items-center gap-1 text-[11px] text-gray-500 dark:text-gray-400">
        <span>{$t('keyboard_shortcut')}</span>
        <kbd
          class="inline-flex min-w-5 items-center justify-center rounded-sm border border-gray-300 bg-gray-100 px-1 py-0.5 font-mono text-[10px] leading-none font-semibold text-gray-700 dark:border-white/15 dark:bg-white/10 dark:text-gray-200"
        >
          B
        </kbd>
      </span>
    </div>

    <div
      class={[
        'rounded-xl border p-3.5 transition-colors duration-150',
        isSensitive
          ? 'border-amber-500/40 bg-amber-500/8 dark:border-amber-400/35 dark:bg-amber-500/10'
          : 'border-gray-200/90 bg-gray-50/70 dark:border-white/10 dark:bg-white/3',
      ]}
    >
      <div class="flex items-center justify-between gap-3">
        <div class="flex min-w-0 items-center gap-2.5">
          <div
            class={[
              'flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors duration-150',
              isSensitive
                ? 'bg-amber-500/20 text-amber-600 dark:bg-amber-400/20 dark:text-amber-300'
                : 'bg-gray-200/80 text-gray-600 dark:bg-white/10 dark:text-gray-300',
            ]}
          >
            <Icon icon={isSensitive ? mdiEyeOffOutline : mdiEyeOutline} size="18" />
          </div>
          <span class="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">
            {$t('sensitive_blur_thumbnail')}
          </span>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={isSensitive}
          aria-label={$t('sensitive_blur_thumbnail')}
          data-testid="sensitive-toggle"
          data-state={isSensitive ? 'yes' : 'no'}
          disabled={isSaving}
          onclick={handleToggle}
          class="inline-grid shrink-0 cursor-pointer grid-cols-2 rounded-lg border border-gray-300/80 bg-gray-200/80 p-0.5 text-xs font-semibold transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-wait disabled:opacity-60 dark:border-white/10 dark:bg-black/30"
        >
          <span
            class={[
              'rounded-md px-2.5 py-1 text-center capitalize transition-all duration-150',
              isSensitive
                ? 'text-gray-500 dark:text-gray-400'
                : 'bg-white text-gray-900 shadow-xs dark:bg-white/15 dark:text-white',
            ]}
          >
            {$t('no')}
          </span>
          <span
            class={[
              'rounded-md px-2.5 py-1 text-center capitalize transition-all duration-150',
              isSensitive ? 'bg-amber-500 text-white shadow-xs' : 'text-gray-500 dark:text-gray-400',
            ]}
          >
            {$t('yes')}
          </span>
        </button>
      </div>

      <div
        class={[
          'mt-2.5 flex items-center gap-1.5 border-t pt-2.5 text-[11px] leading-snug',
          isSensitive
            ? 'border-amber-500/20 text-amber-800/90 dark:border-amber-400/20 dark:text-amber-200/85'
            : 'border-gray-200/80 text-gray-500 dark:border-white/8 dark:text-gray-400',
        ]}
      >
        {#if detail?.manualOverride}
          <Icon icon={mdiLockOutline} size="13" class="shrink-0 opacity-80" />
          <span class="truncate">{$t('sensitive_manual_override_hint')}</span>
        {:else if isSensitive && detail?.matchedPrompt}
          <Icon icon={mdiCreation} size="13" class="shrink-0 text-amber-500 dark:text-amber-300" />
          <span class="truncate">
            {$t('sensitive_auto_detected_hint', {
              values: {
                prompt: detail.matchedPrompt,
                score: detail.confidence === null ? '—' : detail.confidence.toFixed(3),
              },
            })}
          </span>
        {:else}
          <span class="truncate">{$t('sensitive_blur_description')}</span>
        {/if}
      </div>
    </div>
  </section>
{/if}
