<script lang="ts">
  import SettingInputField from '#lib/components/shared-components/settings/SettingInputField.svelte';
  import SettingSwitch from '#lib/components/shared-components/settings/SettingSwitch.svelte';
  import SystemConfigButtonRow from '#lib/components/shared-components/settings/SystemConfigButtonRow.svelte';
  import { SettingInputFieldType } from '#lib/constants.ts';
  import { createPreloadedQuery } from '#lib/queries/client.ts';
  import { getAdminConfigQuery } from '#lib/queries/config-admin.query.ts';
  import { cloneDeep } from 'lodash-es';
  import { t } from 'svelte-i18n';
  import { fade } from 'svelte/transition';
  import SettingSelect from './SettingSelect.svelte';

  const query = createPreloadedQuery(getAdminConfigQuery);
  const config = $derived(query.data);

  let configToEdit = $state(cloneDeep(config));

  const densityOptions = $derived([
    { value: 0.5, text: $t('admin.trickplay_density_ultra') },
    { value: 1, text: $t('admin.trickplay_density_dense') },
    { value: 2, text: $t('admin.trickplay_density_balanced') },
    { value: 4, text: $t('admin.trickplay_density_light') },
  ]);

  const tileSizeOptions = $derived([
    { value: 240, text: '240px' },
    { value: 320, text: '320px' },
    { value: 480, text: '480px' },
  ]);

  const isDisabled = $derived(!configToEdit.trickplay.enabled);
</script>

<div>
  <div in:fade={{ duration: 500 }}>
    <form autocomplete="off" onsubmit={(event) => event.preventDefault()}>
      <div class="ms-4 mt-4 flex flex-col gap-4">
        <SettingSwitch
          title={$t('enabled')}
          subtitle={$t('admin.trickplay_enabled_description')}
          key="trickplay.enabled"
          checked={configToEdit.trickplay.enabled}
          onToggle={(isChecked) => (configToEdit.trickplay.enabled = isChecked)}
          isEdited={configToEdit.trickplay.enabled !== config.trickplay.enabled}
        />

        <SettingSelect
          label={$t('admin.trickplay_interval_scale')}
          desc={$t('admin.trickplay_interval_scale_description')}
          number
          key="trickplay.intervalScale"
          bind:value={configToEdit.trickplay.intervalScale}
          options={densityOptions}
          name="intervalScale"
          isEdited={configToEdit.trickplay.intervalScale !== config.trickplay.intervalScale}
          disabled={isDisabled}
        />

        <SettingSelect
          label={$t('admin.trickplay_tile_size')}
          desc={$t('admin.trickplay_tile_size_description')}
          number
          key="trickplay.tileSize"
          bind:value={configToEdit.trickplay.tileSize}
          options={tileSizeOptions}
          name="tileSize"
          isEdited={configToEdit.trickplay.tileSize !== config.trickplay.tileSize}
          disabled={isDisabled}
        />

        <SettingInputField
          inputType={SettingInputFieldType.NUMBER}
          label={$t('admin.trickplay_quality')}
          description={$t('admin.trickplay_quality_description')}
          key="trickplay.quality"
          bind:value={configToEdit.trickplay.quality}
          required={true}
          isEdited={configToEdit.trickplay.quality !== config.trickplay.quality}
          disabled={isDisabled}
        />

        <SettingInputField
          inputType={SettingInputFieldType.NUMBER}
          label={$t('admin.trickplay_max_tiles')}
          description={$t('admin.trickplay_max_tiles_description')}
          key="trickplay.maxTiles"
          bind:value={configToEdit.trickplay.maxTiles}
          required={true}
          isEdited={configToEdit.trickplay.maxTiles !== config.trickplay.maxTiles}
          disabled={isDisabled}
        />

        <SettingInputField
          inputType={SettingInputFieldType.NUMBER}
          label={$t('admin.job_concurrency', { values: { job: $t('admin.video_trickplay_job') } })}
          description={$t('admin.trickplay_concurrency_description')}
          key="job.videoTrickplay.concurrency"
          bind:value={configToEdit.job.videoTrickplay.concurrency}
          required={true}
          isEdited={configToEdit.job.videoTrickplay.concurrency !== config.job.videoTrickplay.concurrency}
          disabled={isDisabled}
        />

        <SettingSwitch
          title={$t('admin.trickplay_hw_accel')}
          subtitle={$t('admin.trickplay_hw_accel_description')}
          key="trickplay.hardwareAcceleration"
          checked={configToEdit.trickplay.hardwareAcceleration}
          onToggle={(isChecked) => (configToEdit.trickplay.hardwareAcceleration = isChecked)}
          isEdited={configToEdit.trickplay.hardwareAcceleration !== config.trickplay.hardwareAcceleration}
          disabled={isDisabled}
        />

        <SettingSwitch
          title={$t('admin.trickplay_on_demand')}
          subtitle={$t('admin.trickplay_on_demand_description')}
          key="trickplay.generateOnDemand"
          checked={configToEdit.trickplay.generateOnDemand}
          onToggle={(isChecked) => (configToEdit.trickplay.generateOnDemand = isChecked)}
          isEdited={configToEdit.trickplay.generateOnDemand !== config.trickplay.generateOnDemand}
          disabled={isDisabled}
        />
      </div>

      <div class="ms-4">
        <SystemConfigButtonRow bind:configToEdit keys={['trickplay', 'job.videoTrickplay']} />
      </div>
    </form>
  </div>
</div>
