<script lang="ts">
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { createQuery } from '#lib/queries/client.ts';
  import { getStorageQuery } from '#lib/queries/server-info.query.ts';
  import { locale } from '#lib/stores/preferences.store.ts';
  import { getDecimalByteUnitString } from '#lib/utils/byte-units.ts';
  import type { ServerStorageResponseDto } from '@immich/sdk';
  import { Icon, LoadingSpinner, Meter } from '@immich/ui';
  import { mdiChevronDown } from '@mdi/js';
  import { t } from 'svelte-i18n';
  import { slide } from 'svelte/transition';

  type StorageVolume = NonNullable<ServerStorageResponseDto['volumes']>[number];

  let isExpanded = $state(false);

  const hasQuota = $derived(authManager.user.quotaSizeInBytes !== null);
  const showServerStorage = $derived(!hasQuota && authManager.user.isAdmin);
  const isUnlimited = $derived(!hasQuota && !authManager.user.isAdmin);

  const query = createQuery(() => ({ ...getStorageQuery(), enabled: showServerStorage }));
  const serverInfo = $derived(query.data);

  const usedBytes = $derived((showServerStorage ? serverInfo?.diskUseRaw : authManager.user.quotaUsageInBytes) ?? 0);
  const availableBytes = $derived(
    (showServerStorage ? serverInfo?.diskSizeRaw : authManager.user.quotaSizeInBytes) ?? 0,
  );
  const volumes = $derived(showServerStorage ? (serverInfo?.volumes ?? []) : []);

  const thresholds = [
    { from: 0.8, className: 'bg-warning' },
    { from: 0.95, className: 'bg-danger' },
  ];

  const getUsageLabel = (maxPrecision?: number) => {
    const used = getDecimalByteUnitString(usedBytes, $locale, maxPrecision);
    if (isUnlimited) {
      return $t('storage_usage_unlimited', { values: { used } });
    }

    return $t('storage_usage', {
      values: { used, available: getDecimalByteUnitString(availableBytes, $locale, maxPrecision) },
    });
  };

  const getVolumeTooltip = (volume: StorageVolume) => {
    const used = getDecimalByteUnitString(volume.diskUseRaw, $locale, 2);
    const total = getDecimalByteUnitString(volume.diskSizeRaw, $locale, 2);
    const available = getDecimalByteUnitString(volume.diskAvailableRaw, $locale, 2);
    return `${volume.label} (${volume.path}): ${used} / ${total} (${available} free, ${volume.diskUsagePercentage.toFixed(1)}%)`;
  };
</script>

<div class="min-w-52 bg-light-100 p-4 text-sm" title={getUsageLabel(3)}>
  {#if isUnlimited}
    <div class="flex flex-col gap-2 leading-6">
      <span class="font-medium text-immich-dark-gray dark:text-white">{$t('storage')}</span>
      <div class="flex items-center justify-between">
        <span class="text-gray-500 dark:text-gray-300">{getUsageLabel()}</span>
        <span class="text-xl leading-none" aria-label={$t('unlimited')}>∞</span>
      </div>
    </div>
  {:else if showServerStorage && !serverInfo}
    <p class="mb-4 font-medium text-immich-dark-gray dark:text-white">{$t('storage')}</p>
    <LoadingSpinner />
  {:else if volumes.length > 0}
    <button
      type="button"
      class="relative block w-full cursor-pointer text-start focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      aria-expanded={isExpanded}
      onclick={() => (isExpanded = !isExpanded)}
    >
      <Meter
        size="tiny"
        class="bg-light-200"
        containerClass="gap-2 leading-6"
        label={$t('storage')}
        valueLabel={getUsageLabel()}
        value={availableBytes > 0 ? usedBytes / availableBytes : 0}
        {thresholds}
      />
      <span
        class="pointer-events-none absolute end-0 top-1 text-gray-500 transition-transform duration-150 dark:text-gray-400"
        class:rotate-180={isExpanded}
        aria-hidden="true"
      >
        <Icon icon={mdiChevronDown} size="16" />
      </span>
    </button>

    {#if isExpanded}
      <div
        transition:slide={{ duration: 150 }}
        class="mt-2.5 flex flex-col gap-1.5 border-t border-light-200 pt-2 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-300"
      >
        {#each volumes as volume (volume.path)}
          <div class="flex flex-col gap-0.5" title={getVolumeTooltip(volume)}>
            <div class="flex items-center justify-between gap-2">
              <span class="truncate font-medium text-immich-dark-gray dark:text-gray-200">{volume.label}</span>
              <span class="shrink-0 tabular-nums">{volume.diskUsagePercentage.toFixed(0)}%</span>
            </div>
            <div class="flex items-center justify-between gap-2 text-[11px]">
              <span class="tabular-nums">
                {getDecimalByteUnitString(volume.diskUseRaw, $locale)} / {getDecimalByteUnitString(
                  volume.diskSizeRaw,
                  $locale,
                )}
              </span>
              <span class="shrink-0 tabular-nums">
                {$t('storage_free_short', {
                  values: { available: getDecimalByteUnitString(volume.diskAvailableRaw, $locale) },
                })}
              </span>
            </div>
          </div>
        {/each}
      </div>
    {/if}
  {:else}
    <Meter
      size="tiny"
      class="bg-light-200"
      containerClass="gap-2 leading-6"
      label={$t('storage')}
      valueLabel={getUsageLabel()}
      value={availableBytes > 0 ? usedBytes / availableBytes : 0}
      {thresholds}
    />
  {/if}
</div>
