<script lang="ts">
  import type {
    SmartAction,
    SmartCondition,
    SmartTrigger,
    SmartWorkflowItem,
  } from '#lib/components/workflows/smart-workflow-types.ts';
  import { sensitiveAssetsManager } from '#lib/managers/sensitive-assets-manager.svelte.ts';
  import { queryClient } from '#lib/queries/client.ts';
  import { QueryKeys } from '#lib/queries/query-keys.ts';
  import { Route } from '#lib/route.ts';
  import { nsfwDisplaySettings, type NsfwBlurIntensity } from '#lib/stores/preferences.store.ts';
  import { getAssetMediaUrl } from '#lib/utils.ts';
  import {
    AssetMediaSize,
    createSmartWorkflow,
    listSmartWorkflows,
    previewSmartWorkflow,
    runSmartWorkflow,
    updateSmartWorkflow,
    type SmartWorkflowCreateDto,
    type SmartWorkflowPreviewDto,
    type SmartWorkflowPreviewResponseDto,
  } from '@immich/sdk';
  import { Badge, Button, Field, Icon, LoadingSpinner, Switch, toastManager } from '@immich/ui';
  import {
    mdiClose,
    mdiContentSaveOutline,
    mdiEyeOffOutline,
    mdiMagnify,
    mdiPlayOutline,
    mdiPlus,
    mdiRestore,
  } from '@mdi/js';
  import { onMount } from 'svelte';
  import { t } from 'svelte-i18n';
  import { fade } from 'svelte/transition';

  const DEFAULT_NSFW_PROMPTS = [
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
  ];

  const DEFAULT_NEGATIVE_PROMPTS = [
    'clothed person portrait',
    'outdoor landscape scenery',
    'food plate meal',
    'text document receipt',
    'street city architecture',
    'car vehicle',
  ];

  const intensityOptions: { id: NsfwBlurIntensity; label: string }[] = [
    { id: 'subtle', label: 'Subtle' },
    { id: 'medium', label: 'Medium' },
    { id: 'strong', label: 'Strong' },
  ];

  let isLoading = $state(true);
  let isSaving = $state(false);
  let isRunning = $state(false);
  let isPreviewing = $state(false);

  let workflowId = $state<string | null>(null);
  let workflowName = $state('NSFW - Auto Album');
  let autoDetectEnabled = $state(true);
  let triggerOnUpload = $state(true);
  let triggerOnMetadata = $state(true);
  let prompts = $state<string[]>([...DEFAULT_NSFW_PROMPTS]);
  let negativePrompts = $state<string[]>([...DEFAULT_NEGATIVE_PROMPTS]);
  let minSimilarity = $state(0.14);
  let negativeMargin = $state(0.04);
  let addToAlbumEnabled = $state(true);
  let albumName = $state('NSFW - Auto Album');
  let syncAlbum = $state(false);

  let newPositiveWord = $state('');
  let newNegativeWord = $state('');

  let clipModelName = $state('');
  let recommendedMinSimilarity = $state(0.11);
  let typicalSimilarityRange = $state('0.08 – 0.18');
  let lastRunAt = $state<string | null>(null);
  let lastMatchedCount = $state(0);
  let preservedConditions = $state<SmartCondition[]>([]);
  let preservedActions = $state<SmartAction[]>([]);
  let workflowMatchMode = $state<'all' | 'any'>('all');

  let previewResult = $state<SmartWorkflowPreviewResponseDto | null>(null);
  let previewError = $state<string | null>(null);

  const safeNumber = (value: unknown, fallback: number, min: number, max: number): number => {
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(parsed)) {
      return fallback;
    }
    return Math.min(max, Math.max(min, parsed));
  };

  const formatThreshold = (value: unknown, fallback: number): string => {
    const parsed = typeof value === 'number' ? value : Number(value);
    return (Number.isFinite(parsed) ? parsed : fallback).toFixed(3);
  };

  const thresholdPresets = $derived.by(() => {
    const base = recommendedMinSimilarity;
    const isSiglip = clipModelName.toLowerCase().includes('siglip');
    const step = isSiglip ? 0.015 : 0.03;
    const balanced = Number((base + (isSiglip ? 0.03 : 0.02)).toFixed(3));
    const strict = Number(Math.min(0.95, balanced + step).toFixed(3));
    const broad = Number(Math.max(0.01, balanced - step).toFixed(3));
    return [
      { label: `Strict ${strict.toFixed(3)}`, value: strict },
      { label: `Balanced ${balanced.toFixed(3)}`, value: balanced },
      { label: `Broad ${broad.toFixed(3)}`, value: broad },
    ];
  });

  const hydrateFromWorkflow = (workflow: SmartWorkflowItem) => {
    workflowId = workflow.id;
    workflowName = workflow.name;
    autoDetectEnabled = workflow.enabled;
    workflowMatchMode = workflow.matchMode;
    triggerOnUpload = workflow.triggers.includes('onUpload');
    triggerOnMetadata = workflow.triggers.includes('onMetadataChange');
    lastRunAt = workflow.lastRunAt;
    lastMatchedCount = workflow.lastMatchedCount;

    const clipCondition = workflow.conditions.find((c) => c.type === 'clipSimilarity');
    preservedConditions = structuredClone(
      $state.snapshot(workflow.conditions.filter((c) => c !== clipCondition)),
    );
    if (clipCondition && clipCondition.type === 'clipSimilarity') {
      prompts = [...clipCondition.prompts];
      negativePrompts = [...(clipCondition.negativePrompts ?? [])];
      minSimilarity = clipCondition.minSimilarity;
      negativeMargin = clipCondition.negativeMargin ?? 0.02;
    }

    const albumAction = workflow.actions.find((a) => a.type === 'addToAlbum');
    preservedActions = structuredClone(
      $state.snapshot(
        workflow.actions.filter((a) => a.type !== 'setSensitive' && a !== albumAction),
      ),
    );
    if (albumAction && albumAction.type === 'addToAlbum') {
      addToAlbumEnabled = true;
      albumName = albumAction.albumName;
      syncAlbum = Boolean(albumAction.syncAlbum);
    } else {
      addToAlbumEnabled = false;
    }
  };

  const loadSettings = async () => {
    isLoading = true;
    try {
      const response = await listSmartWorkflows();
      clipModelName = response.clipModelName;
      recommendedMinSimilarity = response.recommendedMinSimilarity;
      typicalSimilarityRange = response.typicalSimilarityRange;
      const items = response.workflows as unknown as SmartWorkflowItem[];
      const nsfwWorkflow =
        items.find((wf) => wf.actions.some((a) => a.type === 'setSensitive' && a.isSensitive)) ??
        items.find((wf) => wf.name.toLowerCase().includes('nsfw'));
      if (nsfwWorkflow) {
        hydrateFromWorkflow(nsfwWorkflow);
      } else {
        const isSiglip = clipModelName.toLowerCase().includes('siglip');
        minSimilarity = Number((response.recommendedMinSimilarity + (isSiglip ? 0.03 : 0.02)).toFixed(3));
      }
    } catch {
      toastManager.danger($t('errors.unable_to_load_smart_workflows'));
    } finally {
      isLoading = false;
    }
  };

  onMount(() => {
    void loadSettings();
  });

  const addKeywords = (raw: string, target: 'positive' | 'negative') => {
    const entries = raw
      .split(/[\n,]/)
      .map((item) => item.trim())
      .filter(Boolean);
    if (entries.length === 0) {
      return;
    }

    if (target === 'positive') {
      const merged = [...prompts];
      for (const word of entries) {
        const lower = word.toLowerCase();
        if (merged.some((item) => item.toLowerCase() === lower) || merged.length >= 60) {
          continue;
        }
        merged.push(word);
      }
      prompts = merged;
      newPositiveWord = '';
    } else {
      const merged = [...negativePrompts];
      for (const word of entries) {
        const lower = word.toLowerCase();
        if (merged.some((item) => item.toLowerCase() === lower) || merged.length >= 30) {
          continue;
        }
        merged.push(word);
      }
      negativePrompts = merged;
      newNegativeWord = '';
    }
  };

  const removeKeyword = (word: string, target: 'positive' | 'negative') => {
    if (target === 'positive') {
      if (prompts.length <= 1) {
        toastManager.warning($t('nsfw_min_one_keyword'));
        return;
      }
      prompts = prompts.filter((item) => item !== word);
    } else {
      negativePrompts = negativePrompts.filter((item) => item !== word);
    }
  };

  const buildCondition = (): SmartCondition => {
    const safeMinSim = safeNumber(minSimilarity, recommendedMinSimilarity, 0.01, 1);
    const safeNegMargin = safeNumber(negativeMargin, 0.04, 0, 1);
    return {
      type: 'clipSimilarity',
      prompts: [...prompts],
      minSimilarity: safeMinSim,
      matchMode: 'any',
      negativePrompts: negativePrompts.length > 0 ? [...negativePrompts] : undefined,
      negativeMargin: negativePrompts.length > 0 ? safeNegMargin : undefined,
    };
  };

  const buildWorkflowPayload = (): SmartWorkflowCreateDto => {
    const triggers: SmartTrigger[] = ['manual'];
    if (triggerOnUpload) {
      triggers.unshift('onUpload');
    }
    if (triggerOnMetadata) {
      triggers.push('onMetadataChange');
    }

    const actions: SmartAction[] = [{ type: 'setSensitive', isSensitive: true }];
    if (addToAlbumEnabled && albumName.trim()) {
      actions.push({
        type: 'addToAlbum',
        albumName: albumName.trim(),
        syncAlbum,
      });
    }
    actions.push(...structuredClone($state.snapshot(preservedActions)));

    return {
      name: workflowName.trim() || 'NSFW - Auto Album',
      description:
        'Detect nudity/NSFW media via CLIP keywords with negative contrast, blur thumbnails across timelines, and organize automatically.',
      enabled: autoDetectEnabled,
      matchMode: workflowMatchMode,
      triggers,
      conditions: [buildCondition(), ...structuredClone($state.snapshot(preservedConditions))],
      actions,
    } as unknown as SmartWorkflowCreateDto;
  };

  const saveWorkflow = async (): Promise<string> => {
    const payload = buildWorkflowPayload();
    if (workflowId) {
      const updated = await updateSmartWorkflow({ id: workflowId, smartWorkflowUpdateDto: payload });
      workflowId = updated.id;
      return updated.id;
    }
    const created = await createSmartWorkflow({ smartWorkflowCreateDto: payload });
    workflowId = created.id;
    return created.id;
  };

  const handleSave = async () => {
    isSaving = true;
    try {
      await saveWorkflow();
      toastManager.success($t('nsfw_settings_saved'));
      await loadSettings();
    } catch (error: unknown) {
      const apiError = error as { data?: { message?: string } };
      toastManager.danger(apiError?.data?.message || $t('errors.cant_apply_changes'));
    } finally {
      isSaving = false;
    }
  };

  const handleSaveAndRun = async () => {
    isRunning = true;
    try {
      const id = await saveWorkflow();
      const result = await runSmartWorkflow({ id });
      await Promise.all([
        sensitiveAssetsManager.refresh(),
        queryClient.invalidateQueries({ queryKey: QueryKeys.albums() }),
        queryClient.invalidateQueries({ queryKey: ['tags'] }),
        queryClient.invalidateQueries({ queryKey: ['assets'] }),
      ]);
      const summary = [
        `Matched ${result.matchedCount.toLocaleString()} assets`,
        `applied ${result.appliedCount.toLocaleString()} updates`,
        `in ${result.durationMs} ms`,
      ];
      if (result.skippedManualOverrides > 0) {
        summary.push(`preserved ${result.skippedManualOverrides} manual overrides`);
      }
      toastManager.success(summary.join(' · '));
      await loadSettings();
    } catch (error: unknown) {
      const apiError = error as { data?: { message?: string } };
      toastManager.danger(apiError?.data?.message || $t('smart_workflow_run_failed'));
    } finally {
      isRunning = false;
    }
  };

  const handlePreview = async () => {
    isPreviewing = true;
    previewError = null;
    try {
      const dto = {
        matchMode: 'all',
        conditions: [buildCondition()],
        limit: 12,
      } as unknown as SmartWorkflowPreviewDto;
      previewResult = await previewSmartWorkflow({ smartWorkflowPreviewDto: dto });
    } catch (error: unknown) {
      const apiError = error as { data?: { message?: string }; message?: string };
      previewError = apiError?.data?.message || apiError?.message || $t('smart_workflow_preview_failed');
      previewResult = null;
    } finally {
      isPreviewing = false;
    }
  };

  const resetDefaults = () => {
    const isSiglip = clipModelName.toLowerCase().includes('siglip');
    prompts = [...DEFAULT_NSFW_PROMPTS];
    negativePrompts = [...DEFAULT_NEGATIVE_PROMPTS];
    minSimilarity = Number((recommendedMinSimilarity + (isSiglip ? 0.03 : 0.02)).toFixed(3));
    negativeMargin = 0.04;
    toastManager.info($t('nsfw_defaults_restored'));
  };
</script>

<section class="my-4">
  <div in:fade={{ duration: 300 }}>
    <div class="flex flex-col gap-6 sm:ms-8">
      <div
        class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200/90 bg-gray-50/70 p-4 dark:border-white/10 dark:bg-white/3"
      >
        <div class="flex items-center gap-3">
          <div
            class="flex size-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-300"
          >
            <Icon icon={mdiEyeOffOutline} size="22" />
          </div>
          <div>
            <div class="flex items-center gap-2">
              <p class="text-sm font-semibold text-gray-900 dark:text-gray-100">{$t('nsfw_status_heading')}</p>
              <Badge color={sensitiveAssetsManager.count > 0 ? 'warning' : 'secondary'} size="small">
                {sensitiveAssetsManager.count.toLocaleString()}
                {$t('sensitive_blurred_count')}
              </Badge>
            </div>
            <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              {#if lastRunAt}
                Last scan: {new Date(lastRunAt).toLocaleString()} · {lastMatchedCount.toLocaleString()} matched
              {:else}
                {$t('nsfw_status_hint')}
              {/if}
            </p>
          </div>
        </div>

        <a href={Route.workflows()} class="text-xs font-semibold text-primary hover:underline">
          {$t('nsfw_open_workflows')} →
        </a>
      </div>

      <div class="flex flex-col gap-5">
        <h3 class="text-xs font-semibold tracking-wider text-gray-500 uppercase dark:text-gray-400">
          {$t('nsfw_display_section')}
        </h3>

        <Field label={$t('nsfw_enable_blur')} description={$t('nsfw_enable_blur_description')}>
          <Switch
            data-testid="nsfw-master-blur-switch"
            checked={$nsfwDisplaySettings.enabled}
            onCheckedChange={(checked) => ($nsfwDisplaySettings = { ...$nsfwDisplaySettings, enabled: checked })}
          />
        </Field>

        <div class="flex flex-col gap-2">
          <div class="flex items-center justify-between gap-4">
            <div>
              <p class="text-sm font-medium text-gray-900 dark:text-gray-100">{$t('nsfw_blur_intensity')}</p>
              <p class="text-xs text-gray-500 dark:text-gray-400">{$t('nsfw_blur_intensity_description')}</p>
            </div>
            <div
              class="inline-grid grid-cols-3 rounded-lg border border-gray-300/80 bg-gray-100 p-0.5 text-xs font-semibold dark:border-white/10 dark:bg-black/30"
              role="radiogroup"
              aria-label={$t('nsfw_blur_intensity')}
            >
              {#each intensityOptions as option (option.id)}
                {const active = $derived($nsfwDisplaySettings.intensity === option.id)}
                <button
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onclick={() => ($nsfwDisplaySettings = { ...$nsfwDisplaySettings, intensity: option.id })}
                  class={[
                    'cursor-pointer rounded-md px-3 py-1 transition-all',
                    active
                      ? 'bg-primary text-white shadow-xs'
                      : 'text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-200',
                  ]}
                >
                  {option.label}
                </button>
              {/each}
            </div>
          </div>
        </div>

        <Field label={$t('nsfw_reveal_on_hover')} description={$t('nsfw_reveal_on_hover_description')}>
          <Switch
            data-testid="nsfw-reveal-hover-switch"
            checked={$nsfwDisplaySettings.revealOnHover}
            onCheckedChange={(checked) => ($nsfwDisplaySettings = { ...$nsfwDisplaySettings, revealOnHover: checked })}
          />
        </Field>

        <Field label={$t('nsfw_show_badge')} description={$t('nsfw_show_badge_description')}>
          <Switch
            checked={$nsfwDisplaySettings.showBadge}
            onCheckedChange={(checked) => ($nsfwDisplaySettings = { ...$nsfwDisplaySettings, showBadge: checked })}
          />
        </Field>
      </div>

      <div class="border-t border-gray-200 pt-6 dark:border-immich-dark-gray">
        <div class="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="text-xs font-semibold tracking-wider text-gray-500 uppercase dark:text-gray-400">
              {$t('nsfw_detection_section')}
            </h3>
            <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              {$t('nsfw_detection_description')}
            </p>
          </div>
          <Button size="small" variant="ghost" color="secondary" leadingIcon={mdiRestore} onclick={resetDefaults}>
            {$t('nsfw_reset_defaults')}
          </Button>
        </div>

        {#if isLoading}
          <div class="flex items-center justify-center py-8">
            <LoadingSpinner />
          </div>
        {:else}
          <div class="flex flex-col gap-5">
            <Field label={$t('nsfw_auto_detect_enabled')} description={$t('nsfw_auto_detect_enabled_description')}>
              <Switch bind:checked={autoDetectEnabled} />
            </Field>

            <div class="flex flex-wrap gap-4 text-xs text-gray-700 dark:text-gray-300">
              <label class="inline-flex cursor-pointer items-center gap-2">
                <input type="checkbox" bind:checked={triggerOnUpload} class="size-4 rounded-sm accent-primary" />
                <span>{$t('smart_trigger_on_upload')}</span>
              </label>
              <label class="inline-flex cursor-pointer items-center gap-2">
                <input type="checkbox" bind:checked={triggerOnMetadata} class="size-4 rounded-sm accent-primary" />
                <span>{$t('smart_trigger_on_metadata')}</span>
              </label>
            </div>

            <div
              class="flex flex-col gap-2 rounded-xl border border-gray-200/90 bg-white p-4 dark:border-white/10 dark:bg-white/2"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-sm font-medium text-gray-900 dark:text-gray-100">
                  {$t('nsfw_positive_keywords')} ({prompts.length}/60)
                </span>
                <span class="text-[11px] text-gray-500 dark:text-gray-400">
                  Press Enter or paste comma-separated keywords
                </span>
              </div>

              <div class="flex gap-2">
                <input
                  type="text"
                  data-testid="nsfw-add-keyword-input"
                  bind:value={newPositiveWord}
                  placeholder="Add keyword (e.g. nude selfie, explicit)..."
                  onkeydown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      addKeywords(newPositiveWord, 'positive');
                    }
                  }}
                  class="flex-1 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-900 focus:border-primary focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                />
                <Button
                  size="small"
                  color="primary"
                  variant="outline"
                  leadingIcon={mdiPlus}
                  onclick={() => addKeywords(newPositiveWord, 'positive')}
                >
                  {$t('add')}
                </Button>
              </div>

              <div class="mt-1 flex flex-wrap gap-1.5" data-testid="nsfw-keywords-list">
                {#each prompts as word (word)}
                  <span
                    class="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-200"
                  >
                    <span>{word}</span>
                    <button
                      type="button"
                      aria-label="Remove {word}"
                      onclick={() => removeKeyword(word, 'positive')}
                      class="cursor-pointer rounded-full p-0.5 opacity-70 hover:bg-amber-500/20 hover:opacity-100"
                    >
                      <Icon icon={mdiClose} size="12" />
                    </button>
                  </span>
                {/each}
              </div>
            </div>

            <div
              class="flex flex-col gap-2 rounded-xl border border-gray-200/90 bg-white p-4 dark:border-white/10 dark:bg-white/2"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-sm font-medium text-gray-900 dark:text-gray-100">
                  {$t('nsfw_negative_keywords')} ({negativePrompts.length}/30)
                </span>
                <span class="text-[11px] text-gray-500 dark:text-gray-400">
                  Suppresses false positives (clothed portraits, scenery, documents)
                </span>
              </div>

              <div class="flex gap-2">
                <input
                  type="text"
                  bind:value={newNegativeWord}
                  placeholder="Add negative keyword (e.g. clothed portrait, beach)..."
                  onkeydown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      addKeywords(newNegativeWord, 'negative');
                    }
                  }}
                  class="flex-1 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-900 focus:border-primary focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                />
                <Button
                  size="small"
                  color="secondary"
                  variant="outline"
                  leadingIcon={mdiPlus}
                  onclick={() => addKeywords(newNegativeWord, 'negative')}
                >
                  {$t('add')}
                </Button>
              </div>

              <div class="mt-1 flex flex-wrap gap-1.5">
                {#each negativePrompts as word (word)}
                  <span
                    class="inline-flex items-center gap-1 rounded-full border border-gray-300 bg-gray-100 px-2.5 py-0.5 text-xs text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300"
                  >
                    <span>{word}</span>
                    <button
                      type="button"
                      aria-label="Remove {word}"
                      onclick={() => removeKeyword(word, 'negative')}
                      class="cursor-pointer rounded-full p-0.5 opacity-70 hover:bg-gray-300/60 hover:opacity-100 dark:hover:bg-gray-700"
                    >
                      <Icon icon={mdiClose} size="12" />
                    </button>
                  </span>
                {/each}
              </div>
            </div>

            <div
              class="flex flex-col gap-3 rounded-xl border border-gray-200/90 bg-white p-4 dark:border-white/10 dark:bg-white/2"
            >
              <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600 dark:text-gray-300">
                <span>
                  Model: <strong class="font-mono">{clipModelName || 'CLIP'}</strong> · Typical range:
                  <strong>{typicalSimilarityRange}</strong>
                </span>
                <div class="flex gap-1.5">
                  {#each thresholdPresets as preset (preset.value)}
                    <button
                      type="button"
                      onclick={() => (minSimilarity = preset.value)}
                      class={[
                        'cursor-pointer rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors',
                        Math.abs(safeNumber(minSimilarity, recommendedMinSimilarity, 0.01, 1) - preset.value) < 0.001
                          ? 'border-primary bg-primary/15 text-primary'
                          : 'border-gray-300 text-gray-600 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800',
                      ]}
                    >
                      {preset.label}
                    </button>
                  {/each}
                </div>
              </div>

              <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label class="flex flex-col gap-1.5 text-xs">
                  <div class="flex items-center justify-between">
                    <span class="font-medium text-gray-700 dark:text-gray-300">{$t('nsfw_similarity_threshold')}</span>
                    <span class="font-mono font-semibold text-primary">
                      {formatThreshold(minSimilarity, recommendedMinSimilarity)}
                    </span>
                  </div>
                  <div class="flex items-center gap-2">
                    <input
                      type="range"
                      min="0.08"
                      max="0.4"
                      step="0.005"
                      bind:value={minSimilarity}
                      class="flex-1 accent-primary"
                    />
                    <input
                      type="number"
                      min="0.01"
                      max="1"
                      step="0.005"
                      bind:value={minSimilarity}
                      class="w-20 rounded-lg border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                    />
                  </div>
                </label>

                <label class="flex flex-col gap-1.5 text-xs">
                  <div class="flex items-center justify-between">
                    <span class="font-medium text-gray-700 dark:text-gray-300">{$t('nsfw_negative_margin')}</span>
                    <span class="font-mono font-semibold text-gray-700 dark:text-gray-200">
                      {formatThreshold(negativeMargin, 0.04)}
                    </span>
                  </div>
                  <div class="flex items-center gap-2">
                    <input
                      type="range"
                      min="0"
                      max="0.08"
                      step="0.005"
                      bind:value={negativeMargin}
                      class="flex-1 accent-primary"
                    />
                    <input
                      type="number"
                      min="0"
                      max="1"
                      step="0.005"
                      bind:value={negativeMargin}
                      class="w-20 rounded-lg border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                    />
                  </div>
                </label>
              </div>
            </div>

            <div
              class="flex flex-col gap-3 rounded-xl border border-gray-200/90 bg-white p-4 dark:border-white/10 dark:bg-white/2"
            >
              <Field label={$t('nsfw_collect_in_album')} description={$t('nsfw_collect_in_album_description')}>
                <Switch bind:checked={addToAlbumEnabled} />
              </Field>

              {#if addToAlbumEnabled}
                <div class="flex flex-col gap-2 pt-1">
                  <label class="flex flex-col gap-1 text-xs">
                    <span class="font-medium text-gray-700 dark:text-gray-300">{$t('nsfw_album_name')}</span>
                    <input
                      type="text"
                      bind:value={albumName}
                      placeholder="NSFW - Auto Album"
                      class="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-900 focus:border-primary focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                    />
                  </label>
                  <label class="inline-flex cursor-pointer items-center gap-2 text-xs text-gray-600 dark:text-gray-400">
                    <input type="checkbox" bind:checked={syncAlbum} class="size-3.5 rounded-sm accent-primary" />
                    <span>{$t('nsfw_sync_album')}</span>
                  </label>
                </div>
              {/if}
            </div>

            {#if previewError}
              <div
                class="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300"
              >
                {previewError}
              </div>
            {:else if previewResult}
              <div
                class="flex flex-col gap-3 rounded-xl border border-gray-200/90 bg-gray-50/70 p-4 dark:border-white/10 dark:bg-white/3"
              >
                <div class="flex flex-wrap items-center gap-2 text-xs">
                  <Badge color="warning" size="small">
                    {previewResult.totalMatches.toLocaleString()} matches
                  </Badge>
                  <Badge color="secondary" size="small">
                    {previewResult.durationMs} ms
                  </Badge>
                  <span class="text-gray-500 dark:text-gray-400">
                    Top {previewResult.samples.length} previews (blurred)
                  </span>
                </div>

                {#if previewResult.samples.length > 0}
                  <div class="grid grid-cols-3 gap-2 sm:grid-cols-6">
                    {#each previewResult.samples as sample (sample.id)}
                      <div class="relative aspect-square overflow-hidden rounded-lg bg-gray-200 dark:bg-gray-800">
                        <img
                          src={getAssetMediaUrl({
                            id: sample.id,
                            size: AssetMediaSize.Thumbnail,
                            cacheKey: sample.thumbhash ?? undefined,
                          })}
                          alt={sample.originalFileName}
                          class="size-full scale-110 object-cover blur-xl brightness-75"
                          loading="lazy"
                        />
                        {#if sample.similarityScore !== null}
                          <div
                            class="absolute inset-x-1 bottom-1 truncate rounded-sm bg-black/75 px-1.5 py-0.5 font-mono text-[10px] text-white"
                          >
                            {sample.similarityScore.toFixed(3)} · {sample.matchedPrompt}
                          </div>
                        {/if}
                      </div>
                    {/each}
                  </div>
                {/if}
              </div>
            {/if}

            <div class="flex flex-wrap items-center justify-end gap-2 pt-2">
              <Button
                size="small"
                color="secondary"
                variant="outline"
                leadingIcon={mdiMagnify}
                disabled={isPreviewing || isSaving || isRunning}
                onclick={() => void handlePreview()}
              >
                {isPreviewing ? $t('searching') : $t('preview_matches')}
              </Button>
              <Button
                size="small"
                color="secondary"
                variant="filled"
                leadingIcon={mdiContentSaveOutline}
                disabled={isSaving || isRunning}
                onclick={() => void handleSave()}
              >
                {isSaving ? $t('saving') : $t('save')}
              </Button>
              <Button
                size="small"
                color="primary"
                variant="filled"
                leadingIcon={mdiPlayOutline}
                disabled={isRunning || isSaving}
                onclick={() => void handleSaveAndRun()}
              >
                {isRunning ? $t('running') : $t('nsfw_save_and_run')}
              </Button>
            </div>
          </div>
        {/if}
      </div>
    </div>
  </div>
</section>
