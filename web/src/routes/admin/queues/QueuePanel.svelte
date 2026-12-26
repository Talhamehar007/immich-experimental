<script lang="ts">
  import { createPreloadedQuery, executeMutation } from '#lib/queries/client.ts';
  import { getUserConfigQuery } from '#lib/queries/config-user.query.ts';
  import { runQueueCommandLegacyMutation } from '#lib/queries/queue.query.ts';
  import { asQueueItem } from '#lib/services/queue.service.ts';
  import { locale } from '#lib/stores/preferences.store.ts';
  import { uploadAssetsStore } from '#lib/stores/upload.ts';
  import { QueueCommand, QueueName, type QueueCommandDto, type QueueResponseDto } from '@immich/sdk';
  import { Icon, toastManager } from '@immich/ui';
  import { mdiCloudUploadOutline } from '@mdi/js';
  import type { Component } from 'svelte';
  import { t } from 'svelte-i18n';
  import QueueCard from './QueueCard.svelte';
  import QueueStorageMigrationDescription from './QueueStorageMigrationDescription.svelte';

  type Props = {
    queues: QueueResponseDto[];
  };

  let { queues }: Props = $props();
  const query = createPreloadedQuery(getUserConfigQuery);
  const { machineLearning, trickplay } = $derived(query.data);
  let { stats, remainingUploads } = uploadAssetsStore;
  let uploadedCount = $derived(Math.max(0, $stats.total - $remainingUploads));

  type QueueDetails = {
    description?: Component;
    allText?: string;
    refreshText?: string;
    missingText: string;
    disabled?: boolean;
    handleCommand?: (jobId: QueueName, jobCommand: QueueCommandDto) => Promise<void>;
  };

  const queueDetails: Partial<Record<QueueName, QueueDetails>> = $derived({
    [QueueName.ThumbnailGeneration]: {
      allText: $t('all'),
      missingText: $t('missing'),
    },
    [QueueName.VideoTrickplay]: {
      allText: $t('all'),
      missingText: $t('missing'),
      disabled: !trickplay.enabled,
    },
    [QueueName.MetadataExtraction]: {
      allText: $t('all'),
      missingText: $t('missing'),
    },
    [QueueName.Library]: {
      missingText: $t('rescan'),
    },
    [QueueName.Sidecar]: {
      allText: $t('sync'),
      missingText: $t('discover'),
    },
    [QueueName.SmartSearch]: {
      allText: $t('all'),
      missingText: $t('missing'),
      disabled: !machineLearning.clip.enabled,
    },
    [QueueName.DuplicateDetection]: {
      allText: $t('all'),
      missingText: $t('missing'),
      disabled: !machineLearning.duplicateDetection.enabled,
    },
    [QueueName.FaceDetection]: {
      allText: $t('reset'),
      refreshText: $t('refresh'),
      missingText: $t('missing'),
      disabled: !machineLearning.facialRecognition.enabled,
    },
    [QueueName.FacialRecognition]: {
      allText: $t('reset'),
      missingText: $t('missing'),
      disabled: !machineLearning.facialRecognition.enabled,
    },
    [QueueName.Ocr]: {
      allText: $t('all'),
      missingText: $t('missing'),
      disabled: !machineLearning.ocr.enabled,
    },
    [QueueName.VideoConversion]: {
      allText: $t('all'),
      missingText: $t('missing'),
    },
    [QueueName.StorageTemplateMigration]: {
      missingText: $t('start'),
      description: QueueStorageMigrationDescription,
    },
    [QueueName.Migration]: {
      missingText: $t('start'),
    },
  });

  const queueList = $derived(Object.entries(queueDetails) as [QueueName, QueueDetails][]);

  const handleCommand = async (name: QueueName, dto: QueueCommandDto) => {
    const item = asQueueItem($t, { name });

    const reprocessesAllFaces = dto.force && (name === QueueName.FaceDetection || name === QueueName.FacialRecognition);

    await executeMutation(runQueueCommandLegacyMutation, [{ name, queueCommandDto: dto }], {
      confirm: reprocessesAllFaces && { prompt: $t('admin.confirm_reprocess_all_faces') },
      onSuccess: () => {
        if (dto.command === QueueCommand.Empty) {
          toastManager.primary($t('admin.cleared_jobs', { values: { job: item.title } }));
        }
      },
    });
  };
</script>

<div class="mt-10 flex flex-col gap-7">
  {#if $remainingUploads > 0}
    <div
      class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/25 bg-primary/10 px-5 py-4 text-sm text-immich-dark-bg dark:text-immich-gray"
      data-testid="upload-queue-banner"
    >
      <div class="flex items-center gap-3">
        <Icon icon={mdiCloudUploadOutline} size="24" class="shrink-0 text-primary" />
        <div class="flex flex-col">
          <span class="font-semibold text-primary">
            Browser upload in progress — {$remainingUploads.toLocaleString($locale)} remaining
          </span>
          <span class="text-xs opacity-80 tabular-nums">
            {uploadedCount.toLocaleString($locale)} / {$stats.total.toLocaleString($locale)} uploaded. Server queues receive
            and process assets as each upload completes.
          </span>
        </div>
      </div>
    </div>
  {/if}
  {#each queueList as [queueName, props] (queueName)}
    {const queue = $derived(queues.find(({ name }) => name === queueName))}
    {#if queue}
      <QueueCard {queue} onCommand={(command) => handleCommand(queueName, command)} {...props} />
    {/if}
  {/each}
</div>
