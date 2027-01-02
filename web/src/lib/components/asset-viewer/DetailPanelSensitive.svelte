<script lang="ts">
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { sensitiveAssetsManager } from '#lib/managers/sensitive-assets-manager.svelte.ts';
  import { getAssetSensitivity, type AssetResponseDto, type AssetSensitivityResponseDto } from '@immich/sdk';
  import { Icon, Text, toastManager } from '@immich/ui';
  import { mdiEyeOffOutline, mdiEyeOutline } from '@mdi/js';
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
  <section class="mt-4 border-t border-gray-200 px-6 py-4 dark:border-immich-dark-gray">
    <div class="flex items-start justify-between gap-3">
      <div class="flex min-w-0 items-start gap-3">
        <div
          class={[
            'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg',
            isSensitive
              ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
              : 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400',
          ]}
        >
          <Icon icon={isSensitive ? mdiEyeOffOutline : mdiEyeOutline} size="18" />
        </div>
        <div class="min-w-0">
          <div class="flex items-center gap-2">
            <Text size="small" fontWeight="semi-bold">{$t('sensitive_blur_thumbnail')}</Text>
            <kbd
              class="rounded-sm border border-gray-300 bg-gray-100 px-1.5 py-0.5 font-mono text-[10px] text-gray-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300"
            >
              B
            </kbd>
          </div>
          <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            {#if detail?.manualOverride}
              {$t('sensitive_manual_override_hint')}
            {:else if isSensitive && detail?.matchedPrompt}
              {$t('sensitive_auto_detected_hint', {
                values: {
                  prompt: detail.matchedPrompt,
                  score: detail.confidence === null ? '—' : detail.confidence.toFixed(3),
                },
              })}
            {:else}
              {$t('sensitive_blur_description')}
            {/if}
          </p>
        </div>
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={isSensitive}
        aria-label={$t('sensitive_blur_thumbnail')}
        data-testid="sensitive-toggle"
        disabled={isSaving}
        onclick={handleToggle}
        class={[
          'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50',
          isSensitive
            ? 'border-amber-500 bg-amber-500 text-white'
            : 'border-gray-300 bg-gray-100 text-gray-700 hover:bg-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700',
        ]}
      >
        <span
          class={[
            'inline-block size-2 rounded-full transition-colors',
            isSensitive ? 'bg-white' : 'bg-gray-400 dark:bg-gray-500',
          ]}
        ></span>
        <span class="capitalize">{isSensitive ? $t('yes') : $t('no')}</span>
      </button>
    </div>
  </section>
{/if}
