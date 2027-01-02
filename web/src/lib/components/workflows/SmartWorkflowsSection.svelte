<script lang="ts">
  import { sensitiveAssetsManager } from '#lib/managers/sensitive-assets-manager.svelte.ts';
  import { queryClient } from '#lib/queries/client.ts';
  import { QueryKeys } from '#lib/queries/query-keys.ts';
  import {
    createSmartWorkflow,
    deleteSmartWorkflow,
    listSmartWorkflows,
    runSmartWorkflow,
    updateSmartWorkflow,
    type SmartWorkflowCreateDto,
  } from '@immich/sdk';
  import { Badge, Button, Icon, IconButton, LoadingSpinner, toastManager } from '@immich/ui';
  import {
    mdiCalendarRange,
    mdiCellphoneScreenshot,
    mdiCreation,
    mdiDeleteOutline,
    mdiEyeOffOutline,
    mdiFileDocumentOutline,
    mdiPencilOutline,
    mdiPlayOutline,
    mdiPlus,
    mdiVideo4kBox,
  } from '@mdi/js';
  import { onMount } from 'svelte';
  import { t } from 'svelte-i18n';
  import SmartWorkflowEditorModal from './SmartWorkflowEditorModal.svelte';
  import type { SmartAction, SmartCondition, SmartWorkflowDraft, SmartWorkflowItem } from './smart-workflow-types.ts';

  let workflows = $state<SmartWorkflowItem[]>([]);
  let clipModelName = $state('');
  let recommendedMinSimilarity = $state(0.11);
  let typicalSimilarityRange = $state('0.08 – 0.18');
  let isLoading = $state(true);
  let runningWorkflowId = $state<string | null>(null);
  let editorDraft = $state<SmartWorkflowDraft | null>(null);

  const loadWorkflows = async () => {
    isLoading = true;
    try {
      const response = await listSmartWorkflows();
      workflows = response.workflows as unknown as SmartWorkflowItem[];
      clipModelName = response.clipModelName;
      recommendedMinSimilarity = response.recommendedMinSimilarity;
      typicalSimilarityRange = response.typicalSimilarityRange;
    } catch {
      toastManager.danger($t('errors.unable_to_load_smart_workflows'));
    } finally {
      isLoading = false;
    }
  };

  onMount(() => {
    void loadWorkflows();
  });

  const buildPresets = () => [
    {
      id: 'year-2025',
      title: '2025 Auto-Album',
      subtitle: 'All photos & videos from 2025 → Album "2025"',
      icon: mdiCalendarRange,
      draft: (): SmartWorkflowDraft => ({
        name: '2025 Auto-Album',
        description: 'Automatically collect every photo and video taken in 2025 into album 2025.',
        enabled: true,
        matchMode: 'all',
        triggers: ['onUpload', 'onMetadataChange', 'manual'],
        conditions: [{ type: 'dateYear', years: [2025] }],
        actions: [{ type: 'addToAlbum', albumName: '2025', syncAlbum: false }],
      }),
    },
    {
      id: 'smart-screenshots',
      title: 'Smart Screenshots (CLIP)',
      subtitle: 'Semantic CLIP similarity → Album "Screenshots"',
      icon: mdiCellphoneScreenshot,
      draft: (): SmartWorkflowDraft => ({
        name: 'Smart Screenshots',
        description: 'Detect phone and desktop screenshots via CLIP embedding similarity.',
        enabled: true,
        matchMode: 'all',
        triggers: ['onUpload', 'manual'],
        conditions: [
          {
            type: 'clipSimilarity',
            prompts: ['screenshot', 'phone screenshot', 'mobile app screenshot', 'computer screen capture'],
            minSimilarity: recommendedMinSimilarity,
            matchMode: 'any',
            negativePrompts: ['outdoor landscape photo', 'portrait photograph'],
            negativeMargin: 0.015,
          },
        ],
        actions: [{ type: 'addToAlbum', albumName: 'Screenshots', syncAlbum: false }],
      }),
    },
    {
      id: 'nsfw-auto-blur',
      title: 'NSFW / Nudity Auto-Blur',
      subtitle: 'CLIP nudity list → Blur thumbnails & Album',
      icon: mdiEyeOffOutline,
      draft: (): SmartWorkflowDraft => ({
        name: 'NSFW / Nudity Auto-Blur',
        description:
          'Detect nudity/NSFW images via CLIP keywords, blur thumbnails across timeline, and collect in an album.',
        enabled: true,
        matchMode: 'all',
        triggers: ['onUpload', 'manual'],
        conditions: [
          {
            type: 'clipSimilarity',
            prompts: [
              'porn',
              'sex',
              'nsfw',
              'xxx',
              'nude',
              'naked',
              'nudity',
              'hentai',
              'pornography',
              'erotica',
              'boobs',
              'tits',
              'bare breasts',
              'nipples',
              'penis',
              'vagina',
              'pussy',
              'cock',
              'dick',
              'naked ass',
              'blowjob',
              'oral sex',
              'sexual intercourse',
              'masturbation',
              'topless',
              'naked body',
              'nude photograph',
              'nude mirror selfie',
              'explicit adult content',
              'lingerie underwear',
            ],
            minSimilarity: Number((recommendedMinSimilarity + 0.03).toFixed(3)),
            matchMode: 'any',
            negativePrompts: [
              'clothed person portrait',
              'outdoor landscape scenery',
              'food plate meal',
              'text document receipt',
              'street city architecture',
              'car vehicle',
            ],
            negativeMargin: 0.04,
          },
        ],
        actions: [
          { type: 'setSensitive', isSensitive: true },
          { type: 'addToAlbum', albumName: 'Sensitive / NSFW', syncAlbum: false },
        ],
      }),
    },
    {
      id: '4k-videos',
      title: '4K Videos Auto-Album',
      subtitle: 'Videos >= 3840px wide → Album "4K Videos"',
      icon: mdiVideo4kBox,
      draft: (): SmartWorkflowDraft => ({
        name: '4K Videos',
        description: 'Collect 4K UHD videos automatically into a dedicated album.',
        enabled: true,
        matchMode: 'all',
        triggers: ['onUpload', 'manual'],
        conditions: [
          { type: 'assetType', assetTypes: ['VIDEO'] },
          { type: 'dimensions', minWidth: 3840 },
        ],
        actions: [{ type: 'addToAlbum', albumName: '4K Videos', syncAlbum: false }],
      }),
    },
    {
      id: 'documents-receipts',
      title: 'Documents & Receipts',
      subtitle: 'CLIP document detection → Album & Tag',
      icon: mdiFileDocumentOutline,
      draft: (): SmartWorkflowDraft => ({
        name: 'Documents & Receipts',
        description: 'Sort receipts, invoices, and scanned documents automatically.',
        enabled: true,
        matchMode: 'all',
        triggers: ['onUpload', 'manual'],
        conditions: [
          {
            type: 'clipSimilarity',
            prompts: ['printed receipt', 'invoice document', 'scanned paper document', 'bank statement'],
            minSimilarity: recommendedMinSimilarity,
            matchMode: 'any',
            negativePrompts: ['nature scenery', 'group selfie'],
            negativeMargin: 0.015,
          },
        ],
        actions: [
          { type: 'addToAlbum', albumName: 'Documents & Receipts', syncAlbum: false },
          { type: 'addTags', tags: ['document'] },
        ],
      }),
    },
  ];

  const presets = $derived(buildPresets());

  const openBlankEditor = () => {
    editorDraft = {
      name: '',
      description: '',
      enabled: true,
      matchMode: 'all',
      triggers: ['onUpload', 'manual'],
      conditions: [{ type: 'dateYear', years: [new Date().getFullYear()] }],
      actions: [{ type: 'addToAlbum', albumName: '', syncAlbum: false }],
    };
  };

  const openEditModal = (workflow: SmartWorkflowItem) => {
    editorDraft = {
      id: workflow.id,
      name: workflow.name,
      description: workflow.description ?? '',
      enabled: workflow.enabled,
      matchMode: workflow.matchMode,
      triggers: [...workflow.triggers],
      conditions: structuredClone($state.snapshot(workflow.conditions)),
      actions: structuredClone($state.snapshot(workflow.actions)),
    };
  };

  const handleSave = async (dto: SmartWorkflowCreateDto, id?: string) => {
    if (id) {
      await updateSmartWorkflow({ id, smartWorkflowUpdateDto: dto });
      toastManager.success($t('smart_workflow_updated'));
    } else {
      await createSmartWorkflow({ smartWorkflowCreateDto: dto });
      toastManager.success($t('smart_workflow_created'));
    }
    await loadWorkflows();
  };

  const handleToggleEnabled = async (workflow: SmartWorkflowItem) => {
    try {
      await updateSmartWorkflow({
        id: workflow.id,
        smartWorkflowUpdateDto: { enabled: !workflow.enabled },
      });
      await loadWorkflows();
    } catch {
      toastManager.danger($t('errors.cant_apply_changes'));
    }
  };

  const handleRunAll = async (workflow: SmartWorkflowItem) => {
    runningWorkflowId = workflow.id;
    try {
      const result = await runSmartWorkflow({ id: workflow.id });
      const parts = [
        `Matched ${result.matchedCount.toLocaleString()} assets`,
        `applied ${result.appliedCount.toLocaleString()} updates`,
        `in ${result.durationMs} ms`,
      ];
      if (result.createdAlbums.length > 0) {
        parts.push(`created album "${result.createdAlbums.join(', ')}"`);
      }
      if (result.skippedManualOverrides > 0) {
        parts.push(`preserved ${result.skippedManualOverrides} manual overrides`);
      }
      toastManager.success(parts.join(' · '));
      await Promise.all([
        workflow.actions.some((action) => action.type === 'setSensitive')
          ? sensitiveAssetsManager.refresh()
          : Promise.resolve(),
        queryClient.invalidateQueries({ queryKey: QueryKeys.albums() }),
        queryClient.invalidateQueries({ queryKey: ['tags'] }),
        queryClient.invalidateQueries({ queryKey: ['assets'] }),
      ]);
      await loadWorkflows();
    } catch (error: unknown) {
      const apiError = error as { data?: { message?: string } };
      toastManager.danger(apiError?.data?.message || $t('smart_workflow_run_failed'));
    } finally {
      runningWorkflowId = null;
    }
  };

  const handleDelete = async (workflow: SmartWorkflowItem) => {
    try {
      await deleteSmartWorkflow({ id: workflow.id });
      toastManager.info($t('smart_workflow_deleted'));
      await loadWorkflows();
    } catch {
      toastManager.danger($t('errors.cant_apply_changes'));
    }
  };

  const summarizeCondition = (condition: SmartCondition): string => {
    switch (condition.type) {
      case 'dateYear': {
        return `Year: ${condition.years.join(', ')}`;
      }
      case 'dateRange': {
        return `Dates: ${condition.startDate || '...'} → ${condition.endDate || '...'}`;
      }
      case 'clipSimilarity': {
        const preview = condition.prompts.slice(0, 3).join(', ');
        const extra = condition.prompts.length > 3 ? ` +${condition.prompts.length - 3}` : '';
        return `CLIP ≥ ${condition.minSimilarity.toFixed(3)} (${preview}${extra})`;
      }
      case 'assetType': {
        return `Type: ${condition.assetTypes.join(', ')}`;
      }
      case 'filename': {
        return `${condition.usePath ? 'Path' : 'Filename'} ${condition.matchType} "${condition.pattern}"`;
      }
      case 'camera': {
        return `Camera: ${[condition.make, condition.model].filter(Boolean).join(' ')}`;
      }
      case 'location': {
        return `Location: ${[condition.city, condition.state, condition.country].filter(Boolean).join(', ')}`;
      }
      case 'tag': {
        return `Tags (${condition.matchMode}): ${condition.tagValues.join(', ')}`;
      }
      case 'ocrText': {
        return `OCR ${condition.matchType} "${condition.pattern}"`;
      }
      case 'favorite': {
        return condition.isFavorite ? 'Is favorite' : 'Not favorite';
      }
      case 'rating': {
        return `Rating: ${condition.minRating ?? '0'}–${condition.maxRating ?? '5'}★`;
      }
      case 'dimensions': {
        const bits = [
          condition.minWidth ? `W≥${condition.minWidth}` : null,
          condition.minHeight ? `H≥${condition.minHeight}` : null,
          condition.orientation ?? null,
        ].filter(Boolean);
        return `Size: ${bits.join(' ')}`;
      }
    }
  };

  const summarizeAction = (action: SmartAction): string => {
    switch (action.type) {
      case 'addToAlbum': {
        return `Album: "${action.albumName}"${action.syncAlbum ? ' (sync)' : ''}`;
      }
      case 'addTags': {
        return `Tag: ${action.tags.join(', ')}`;
      }
      case 'setSensitive': {
        return action.isSensitive ? 'Blur Thumbnail (Sensitive)' : 'Unblur Thumbnail';
      }
      case 'setFavorite': {
        return action.isFavorite ? 'Favorite' : 'Unfavorite';
      }
      case 'setVisibility': {
        return action.visibility === 'archive' ? 'Archive' : 'Show in Timeline';
      }
    }
  };
</script>

<section class="mt-6 mb-10 flex flex-col gap-5">
  <div class="flex flex-wrap items-center justify-between gap-3">
    <div>
      <div class="flex items-center gap-2">
        <Icon icon={mdiCreation} size="22" class="text-primary" />
        <h2 class="text-lg font-semibold text-gray-900 dark:text-gray-100">{$t('smart_workflows')}</h2>
        {#if sensitiveAssetsManager.count > 0}
          <Badge color="warning" size="small">
            {sensitiveAssetsManager.count}
            {$t('sensitive_blurred_count')}
          </Badge>
        {/if}
      </div>
      <p class="mt-0.5 text-sm text-gray-500 dark:text-gray-400">
        {$t('smart_workflows_subtitle')}
      </p>
    </div>

    <Button color="primary" leadingIcon={mdiPlus} onclick={openBlankEditor}>
      {$t('create_smart_workflow')}
    </Button>
  </div>

  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
    {#each presets as preset (preset.id)}
      <button
        type="button"
        onclick={() => (editorDraft = preset.draft())}
        class="flex flex-col items-start gap-2 rounded-xl border border-gray-200 bg-white p-3.5 text-left transition-all hover:border-primary hover:shadow-xs dark:border-gray-800 dark:bg-gray-900/60 dark:hover:border-primary"
      >
        <div class="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Icon icon={preset.icon} size="20" />
        </div>
        <div class="min-w-0">
          <p class="text-sm font-semibold text-gray-900 dark:text-gray-100">{preset.title}</p>
          <p class="mt-0.5 line-clamp-2 text-xs text-gray-500 dark:text-gray-400">{preset.subtitle}</p>
        </div>
      </button>
    {/each}
  </div>

  {#if isLoading}
    <div class="flex items-center justify-center py-8">
      <LoadingSpinner />
    </div>
  {:else if workflows.length === 0}
    <div
      class="rounded-xl border border-dashed border-gray-300 bg-gray-50/50 px-6 py-8 text-center dark:border-gray-700 dark:bg-gray-900/40"
    >
      <p class="text-sm font-medium text-gray-700 dark:text-gray-200">{$t('smart_workflows_empty_title')}</p>
      <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">{$t('smart_workflows_empty_subtitle')}</p>
    </div>
  {:else}
    <div class="flex flex-col gap-3">
      {#each workflows as workflow (workflow.id)}
        <article
          class="rounded-2xl border border-gray-200 bg-white p-4 transition-colors hover:border-primary/60 dark:border-gray-800 dark:bg-gray-900/60"
        >
          <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div class="min-w-0 flex-1" class:opacity-60={!workflow.enabled}>
              <div class="flex flex-wrap items-center gap-2">
                <h3 class="truncate text-base font-semibold text-gray-900 dark:text-gray-100">{workflow.name}</h3>
                <Badge size="small" color={workflow.enabled ? 'success' : 'secondary'}>
                  {workflow.enabled ? $t('enabled') : $t('disabled')}
                </Badge>
                <Badge size="small" color="secondary">
                  {workflow.matchMode === 'all' ? 'AND' : 'OR'}
                </Badge>
                {#each workflow.triggers as trigger (trigger)}
                  <Badge size="small" color="primary">{trigger}</Badge>
                {/each}
              </div>

              {#if workflow.description}
                <p class="mt-1 text-sm text-gray-600 dark:text-gray-400">{workflow.description}</p>
              {/if}

              <div class="mt-2.5 flex flex-wrap gap-1.5 text-xs">
                {#each workflow.conditions as condition, i (i)}
                  <span class="rounded-md bg-gray-100 px-2 py-0.5 text-gray-700 dark:bg-gray-800 dark:text-gray-200">
                    {summarizeCondition(condition)}
                  </span>
                {/each}
                <span class="px-1 font-semibold text-gray-400">→</span>
                {#each workflow.actions as action, i (i)}
                  <span class="rounded-md bg-primary/10 px-2 py-0.5 font-medium text-primary">
                    {summarizeAction(action)}
                  </span>
                {/each}
              </div>

              {#if workflow.lastRunAt}
                <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
                  Last run: {new Date(workflow.lastRunAt).toLocaleString()} ·
                  {workflow.lastMatchedCount.toLocaleString()} matched ·
                  {workflow.lastAppliedCount.toLocaleString()} applied
                </p>
              {/if}
            </div>

            <div class="flex shrink-0 flex-wrap items-center gap-1.5">
              <Button
                size="small"
                color="primary"
                variant="filled"
                leadingIcon={mdiPlayOutline}
                disabled={runningWorkflowId === workflow.id}
                onclick={() => void handleRunAll(workflow)}
              >
                {runningWorkflowId === workflow.id ? $t('running') : $t('run_on_all_assets')}
              </Button>
              <Button
                size="small"
                color="secondary"
                variant="outline"
                onclick={() => void handleToggleEnabled(workflow)}
              >
                {workflow.enabled ? $t('disable') : $t('enable')}
              </Button>
              <IconButton
                icon={mdiPencilOutline}
                aria-label={$t('edit')}
                size="small"
                variant="ghost"
                color="secondary"
                onclick={() => openEditModal(workflow)}
              />
              <IconButton
                icon={mdiDeleteOutline}
                aria-label={$t('delete')}
                size="small"
                variant="ghost"
                color="danger"
                onclick={() => void handleDelete(workflow)}
              />
            </div>
          </div>
        </article>
      {/each}
    </div>
  {/if}
</section>

{#if editorDraft}
  <SmartWorkflowEditorModal
    initialDraft={editorDraft}
    {clipModelName}
    {recommendedMinSimilarity}
    {typicalSimilarityRange}
    onSave={handleSave}
    onClose={() => (editorDraft = null)}
  />
{/if}
