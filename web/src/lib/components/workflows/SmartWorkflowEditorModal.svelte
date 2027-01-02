<script lang="ts">
  import { getAssetMediaUrl } from '#lib/utils.ts';
  import {
    AssetMediaSize,
    previewSmartWorkflow,
    type SmartWorkflowCreateDto,
    type SmartWorkflowPreviewDto,
    type SmartWorkflowPreviewResponseDto,
  } from '@immich/sdk';
  import {
    Badge,
    Button,
    Icon,
    IconButton,
    LoadingSpinner,
    Modal,
    ModalBody,
    ModalFooter,
    toastManager,
  } from '@immich/ui';
  import { mdiCreation, mdiDeleteOutline, mdiEyeOffOutline, mdiMagnify, mdiPlus } from '@mdi/js';
  import { untrack } from 'svelte';
  import { t } from 'svelte-i18n';
  import type { SmartAction, SmartCondition, SmartTrigger, SmartWorkflowDraft } from './smart-workflow-types.ts';

  interface Props {
    initialDraft: SmartWorkflowDraft;
    clipModelName: string;
    recommendedMinSimilarity: number;
    typicalSimilarityRange: string;
    onSave: (dto: SmartWorkflowCreateDto, id?: string) => Promise<void>;
    onClose: () => void;
  }

  let { initialDraft, clipModelName, recommendedMinSimilarity, typicalSimilarityRange, onSave, onClose }: Props =
    $props();

  const cloneDraft = (draft: SmartWorkflowDraft): SmartWorkflowDraft => structuredClone($state.snapshot(draft));

  let draft = $state<SmartWorkflowDraft>(untrack(() => cloneDraft(initialDraft)));
  let isSaving = $state(false);
  let isPreviewing = $state(false);
  let previewResult = $state<SmartWorkflowPreviewResponseDto | null>(null);
  let previewError = $state<string | null>(null);

  const conditionTypes: { value: SmartCondition['type']; label: string }[] = [
    { value: 'dateYear', label: 'Year' },
    { value: 'dateRange', label: 'Date Range' },
    { value: 'clipSimilarity', label: 'CLIP Visual Similarity' },
    { value: 'assetType', label: 'Media Type' },
    { value: 'filename', label: 'Filename / Path' },
    { value: 'camera', label: 'Camera Make / Model' },
    { value: 'location', label: 'Location' },
    { value: 'tag', label: 'Tags' },
    { value: 'ocrText', label: 'OCR Text' },
    { value: 'favorite', label: 'Favorite' },
    { value: 'rating', label: 'Star Rating' },
    { value: 'dimensions', label: 'Resolution / Orientation' },
  ];

  const actionTypes: { value: SmartAction['type']; label: string }[] = [
    { value: 'addToAlbum', label: 'Add to Album' },
    { value: 'addTags', label: 'Add Tags' },
    { value: 'setSensitive', label: 'Mark Sensitive / Blur Thumbnail' },
    { value: 'setFavorite', label: 'Set Favorite' },
    { value: 'setVisibility', label: 'Set Visibility (Archive / Timeline)' },
  ];

  const createDefaultCondition = (type: SmartCondition['type']): SmartCondition => {
    switch (type) {
      case 'dateYear': {
        return { type: 'dateYear', years: [new Date().getFullYear()] };
      }
      case 'dateRange': {
        return {
          type: 'dateRange',
          startDate: `${new Date().getFullYear()}-01-01`,
          endDate: `${new Date().getFullYear()}-12-31`,
        };
      }
      case 'clipSimilarity': {
        return {
          type: 'clipSimilarity',
          prompts: ['screenshot', 'phone screenshot'],
          minSimilarity: recommendedMinSimilarity,
          matchMode: 'any',
          negativePrompts: [],
          negativeMargin: 0.01,
        };
      }
      case 'assetType': {
        return { type: 'assetType', assetTypes: ['IMAGE'] };
      }
      case 'filename': {
        return { type: 'filename', pattern: 'Screenshot', matchType: 'contains', usePath: false, caseSensitive: false };
      }
      case 'camera': {
        return { type: 'camera', make: '', model: '' };
      }
      case 'location': {
        return { type: 'location', country: '', state: '', city: '' };
      }
      case 'tag': {
        return { type: 'tag', tagValues: ['important'], matchMode: 'any' };
      }
      case 'ocrText': {
        return { type: 'ocrText', pattern: 'invoice', matchType: 'contains' };
      }
      case 'favorite': {
        return { type: 'favorite', isFavorite: true };
      }
      case 'rating': {
        return { type: 'rating', minRating: 4 };
      }
      case 'dimensions': {
        return { type: 'dimensions', minWidth: 3840 };
      }
    }
  };

  const createDefaultAction = (type: SmartAction['type']): SmartAction => {
    switch (type) {
      case 'addToAlbum': {
        return { type: 'addToAlbum', albumName: '', syncAlbum: false };
      }
      case 'addTags': {
        return { type: 'addTags', tags: ['smart'] };
      }
      case 'setSensitive': {
        return { type: 'setSensitive', isSensitive: true };
      }
      case 'setFavorite': {
        return { type: 'setFavorite', isFavorite: true };
      }
      case 'setVisibility': {
        return { type: 'setVisibility', visibility: 'archive' };
      }
    }
  };

  const toggleTrigger = (trigger: SmartTrigger) => {
    if (draft.triggers.includes(trigger)) {
      if (draft.triggers.length <= 1) {
        return;
      }
      draft.triggers = draft.triggers.filter((item) => item !== trigger);
    } else {
      draft.triggers = [...draft.triggers, trigger];
    }
  };

  const addCondition = (type: SmartCondition['type'] = 'dateYear') => {
    draft.conditions = [...draft.conditions, createDefaultCondition(type)];
  };

  const replaceConditionType = (index: number, type: SmartCondition['type']) => {
    draft.conditions = draft.conditions.map((item, i) => (i === index ? createDefaultCondition(type) : item));
  };

  const removeCondition = (index: number) => {
    if (draft.conditions.length <= 1) {
      return;
    }
    draft.conditions = draft.conditions.filter((_, i) => i !== index);
  };

  const addAction = (type: SmartAction['type'] = 'addToAlbum') => {
    draft.actions = [...draft.actions, createDefaultAction(type)];
  };

  const replaceActionType = (index: number, type: SmartAction['type']) => {
    draft.actions = draft.actions.map((item, i) => (i === index ? createDefaultAction(type) : item));
  };

  const removeAction = (index: number) => {
    if (draft.actions.length <= 1) {
      return;
    }
    draft.actions = draft.actions.filter((_, i) => i !== index);
  };

  const parseCsv = (value: string): string[] =>
    value
      .split(/[\n,]/)
      .map((item) => item.trim())
      .filter(Boolean);

  const parseYears = (value: string): number[] =>
    value
      .split(/[\s,]+/)
      .map((item) => Math.trunc(Number(item.trim())))
      .filter((year) => Number.isSafeInteger(year) && year >= 1900 && year <= 2100);

  const toFiniteNumber = (value: unknown): number | undefined => {
    if (value === null || value === undefined || value === '') {
      return undefined;
    }
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  };

  const toFiniteInt = (value: unknown): number | undefined => {
    const parsed = toFiniteNumber(value);
    return parsed === undefined ? undefined : Math.trunc(parsed);
  };

  const sanitizeConditions = (conditions: SmartCondition[]): SmartCondition[] =>
    conditions.map((condition) => {
      if (condition.type === 'clipSimilarity') {
        const cleanedNegatives = (condition.negativePrompts ?? []).map((p) => p.trim()).filter(Boolean);
        const safeMinSim = Math.min(1, Math.max(0.01, toFiniteNumber(condition.minSimilarity) ?? recommendedMinSimilarity));
        const safeNegMargin = Math.min(1, Math.max(0, toFiniteNumber(condition.negativeMargin) ?? 0));
        return {
          ...condition,
          prompts: condition.prompts.map((p) => p.trim()).filter(Boolean),
          minSimilarity: safeMinSim,
          negativePrompts: cleanedNegatives.length > 0 ? cleanedNegatives : undefined,
          negativeMargin: cleanedNegatives.length > 0 ? safeNegMargin : undefined,
        };
      }
      if (condition.type === 'dateRange') {
        return {
          type: 'dateRange',
          startDate: condition.startDate?.trim() || undefined,
          endDate: condition.endDate?.trim() || undefined,
        };
      }
      if (condition.type === 'camera') {
        return {
          type: 'camera',
          make: condition.make?.trim() || undefined,
          model: condition.model?.trim() || undefined,
        };
      }
      if (condition.type === 'location') {
        return {
          type: 'location',
          country: condition.country?.trim() || undefined,
          state: condition.state?.trim() || undefined,
          city: condition.city?.trim() || undefined,
        };
      }
      if (condition.type === 'ocrText') {
        const minScore = toFiniteNumber(condition.minScore);
        return {
          ...condition,
          minScore: minScore === undefined ? undefined : Math.min(1, Math.max(0, minScore)),
        };
      }
      if (condition.type === 'rating') {
        const minRating = toFiniteInt(condition.minRating);
        const maxRating = toFiniteInt(condition.maxRating);
        return {
          type: 'rating',
          minRating: minRating === undefined ? undefined : Math.min(5, Math.max(-1, minRating)),
          maxRating: maxRating === undefined ? undefined : Math.min(5, Math.max(-1, maxRating)),
        };
      }
      if (condition.type === 'dimensions') {
        const minWidth = toFiniteInt(condition.minWidth);
        const minHeight = toFiniteInt(condition.minHeight);
        return {
          type: 'dimensions',
          minWidth: minWidth && minWidth > 0 ? minWidth : undefined,
          minHeight: minHeight && minHeight > 0 ? minHeight : undefined,
          orientation: condition.orientation || undefined,
        };
      }
      return condition;
    });

  const isDraftSensitiveWorkflow = $derived(
    draft.actions.some((action) => action.type === 'setSensitive' && action.isSensitive),
  );

  const handlePreview = async () => {
    isPreviewing = true;
    previewError = null;
    try {
      const cleanedConditions = sanitizeConditions(draft.conditions);
      const previewDto = {
        matchMode: draft.matchMode,
        conditions: cleanedConditions,
        limit: 24,
      } as unknown as SmartWorkflowPreviewDto;
      previewResult = await previewSmartWorkflow({
        smartWorkflowPreviewDto: previewDto,
      });
    } catch (error: unknown) {
      const apiError = error as { data?: { message?: string }; message?: string };
      previewError = apiError?.data?.message || apiError?.message || $t('smart_workflow_preview_failed');
      previewResult = null;
    } finally {
      isPreviewing = false;
    }
  };

  const handleSave = async () => {
    const trimmedName = draft.name.trim();
    if (!trimmedName) {
      toastManager.warning($t('smart_workflow_name_required'));
      return;
    }

    isSaving = true;
    try {
      const payload = {
        name: trimmedName,
        description: draft.description.trim() || null,
        enabled: draft.enabled,
        matchMode: draft.matchMode,
        triggers: draft.triggers,
        conditions: sanitizeConditions(draft.conditions),
        actions: draft.actions,
      } as unknown as SmartWorkflowCreateDto;
      await onSave(payload, draft.id);
      onClose();
    } catch (error: unknown) {
      const apiError = error as { data?: { message?: string } };
      toastManager.danger(apiError?.data?.message || $t('errors.cant_apply_changes'));
    } finally {
      isSaving = false;
    }
  };
</script>

<Modal
  title={draft.id ? $t('edit_smart_workflow') : $t('create_smart_workflow')}
  icon={mdiCreation}
  size="giant"
  {onClose}
>
  <ModalBody>
    <div class="flex flex-col gap-6 p-1">
      <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
        <label class="flex flex-col gap-1.5 text-sm">
          <span class="font-medium text-gray-700 dark:text-gray-200">{$t('workflow_name')}</span>
          <input
            type="text"
            bind:value={draft.name}
            placeholder="e.g. 2025 Photos, Screenshots, NSFW Auto-Blur"
            class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-primary focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
          />
        </label>

        <label class="flex flex-col gap-1.5 text-sm">
          <span class="font-medium text-gray-700 dark:text-gray-200">{$t('workflow_description')}</span>
          <input
            type="text"
            bind:value={draft.description}
            placeholder="Optional summary of what this rule automates"
            class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-primary focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
          />
        </label>
      </div>

      <div
        class="grid grid-cols-1 gap-4 rounded-xl border border-gray-200 bg-gray-50/70 p-4 md:grid-cols-2 dark:border-gray-800 dark:bg-gray-900/50"
      >
        <div class="flex flex-col gap-2">
          <span class="text-xs font-semibold tracking-wide text-gray-500 uppercase dark:text-gray-400">
            {$t('smart_workflow_triggers')}
          </span>
          <div class="flex flex-wrap gap-2">
            {#each [{ id: 'onUpload', label: $t('smart_trigger_on_upload') }, { id: 'onMetadataChange', label: $t('smart_trigger_on_metadata') }, { id: 'manual', label: $t('smart_trigger_manual_all') }] as triggerOption (triggerOption.id)}
              {const active = $derived(draft.triggers.includes(triggerOption.id as SmartTrigger))}
              <button
                type="button"
                onclick={() => toggleTrigger(triggerOption.id as SmartTrigger)}
                class={[
                  'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                  active
                    ? 'border-primary bg-primary/15 text-primary'
                    : 'border-gray-300 bg-white text-gray-600 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300',
                ]}
              >
                {triggerOption.label}
              </button>
            {/each}
          </div>
        </div>

        <div class="flex flex-col gap-2">
          <span class="text-xs font-semibold tracking-wide text-gray-500 uppercase dark:text-gray-400">
            {$t('smart_workflow_match_logic')}
          </span>
          <div class="flex items-center gap-3">
            <select
              bind:value={draft.matchMode}
              class="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-900 focus:border-primary focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
            >
              <option value="all">{$t('smart_match_all')}</option>
              <option value="any">{$t('smart_match_any')}</option>
            </select>

            <label class="inline-flex cursor-pointer items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
              <input type="checkbox" bind:checked={draft.enabled} class="size-4 rounded-sm accent-primary" />
              <span>{$t('enabled')}</span>
            </label>
          </div>
        </div>
      </div>

      <div class="flex flex-col gap-3">
        <div class="flex items-center justify-between">
          <div>
            <h3 class="text-sm font-semibold text-gray-900 dark:text-gray-100">{$t('smart_workflow_conditions')}</h3>
            <p class="text-xs text-gray-500 dark:text-gray-400">{$t('smart_workflow_conditions_help')}</p>
          </div>
          <Button
            size="small"
            variant="outline"
            color="secondary"
            leadingIcon={mdiPlus}
            onclick={() => addCondition('clipSimilarity')}
          >
            {$t('add_condition')}
          </Button>
        </div>

        {#each draft.conditions as condition, index (index)}
          <div
            class="flex flex-col gap-3 rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-950/60"
          >
            <div class="flex items-center justify-between gap-2">
              <select
                value={condition.type}
                onchange={(event) =>
                  replaceConditionType(
                    index,
                    (event.currentTarget as HTMLSelectElement).value as SmartCondition['type'],
                  )}
                class="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-900 focus:border-primary focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
              >
                {#each conditionTypes as option (option.value)}
                  <option value={option.value}>{option.label}</option>
                {/each}
              </select>

              {#if draft.conditions.length > 1}
                <IconButton
                  icon={mdiDeleteOutline}
                  aria-label={$t('remove')}
                  size="small"
                  variant="ghost"
                  color="danger"
                  onclick={() => removeCondition(index)}
                />
              {/if}
            </div>

            {#if condition.type === 'dateYear'}
              <label class="flex flex-col gap-1 text-xs">
                <span class="text-gray-600 dark:text-gray-400">Years (comma separated, e.g. 2025 or 2024, 2025)</span>
                <input
                  type="text"
                  value={condition.years.join(', ')}
                  onchange={(event) => {
                    const parsed = parseYears((event.currentTarget as HTMLInputElement).value);
                    if (parsed.length > 0) {
                      condition.years = parsed;
                    }
                  }}
                  class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                />
              </label>
            {:else if condition.type === 'dateRange'}
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label class="flex flex-col gap-1 text-xs">
                  <span class="text-gray-600 dark:text-gray-400">Start date (inclusive)</span>
                  <input
                    type="date"
                    bind:value={condition.startDate}
                    class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                  />
                </label>
                <label class="flex flex-col gap-1 text-xs">
                  <span class="text-gray-600 dark:text-gray-400">End date (inclusive)</span>
                  <input
                    type="date"
                    bind:value={condition.endDate}
                    class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                  />
                </label>
              </div>
            {:else if condition.type === 'clipSimilarity'}
              <div class="flex flex-col gap-3">
                <div
                  class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-primary/5 px-3 py-2 text-xs text-gray-700 dark:bg-primary/10 dark:text-gray-200"
                >
                  <span>
                    Active model: <strong class="font-mono">{clipModelName}</strong> · Typical match range:
                    <strong>{typicalSimilarityRange}</strong>
                  </span>
                  <button
                    type="button"
                    class="font-medium text-primary hover:underline"
                    onclick={() => (condition.minSimilarity = recommendedMinSimilarity)}
                  >
                    Use recommended ({recommendedMinSimilarity.toFixed(2)})
                  </button>
                </div>

                <label class="flex flex-col gap-1 text-xs">
                  <span class="text-gray-600 dark:text-gray-400">
                    Positive keywords / prompts (comma or newline separated)
                  </span>
                  <textarea
                    rows="2"
                    value={condition.prompts.join(', ')}
                    onchange={(event) => {
                      const parsed = parseCsv((event.currentTarget as HTMLTextAreaElement).value);
                      if (parsed.length > 0) {
                        condition.prompts = parsed;
                      }
                    }}
                    placeholder="screenshot, phone screenshot, computer screen capture"
                    class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                  ></textarea>
                </label>

                <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label class="flex flex-col gap-1 text-xs">
                    <div class="flex items-center justify-between">
                      <span class="text-gray-600 dark:text-gray-400">Minimum cosine similarity</span>
                      <span class="font-mono font-semibold text-primary">{condition.minSimilarity.toFixed(3)}</span>
                    </div>
                    <div class="flex items-center gap-2">
                      <input
                        type="range"
                        min="0.05"
                        max="0.95"
                        step="0.005"
                        bind:value={condition.minSimilarity}
                        class="flex-1 accent-primary"
                      />
                      <input
                        type="number"
                        min="0.01"
                        max="1"
                        step="0.005"
                        bind:value={condition.minSimilarity}
                        class="w-20 rounded-lg border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                      />
                    </div>
                  </label>

                  <label class="flex flex-col gap-1 text-xs">
                    <span class="text-gray-600 dark:text-gray-400">Keyword match mode</span>
                    <select
                      bind:value={condition.matchMode}
                      class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                    >
                      <option value="any">Match ANY keyword (OR)</option>
                      <option value="all">Match ALL keywords (AND)</option>
                    </select>
                  </label>
                </div>

                <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label class="flex flex-col gap-1 text-xs sm:col-span-2">
                    <span class="text-gray-600 dark:text-gray-400">
                      Optional negative keywords (reduces false positives)
                    </span>
                    <input
                      type="text"
                      value={(condition.negativePrompts ?? []).join(', ')}
                      onchange={(event) => {
                        condition.negativePrompts = parseCsv((event.currentTarget as HTMLInputElement).value);
                      }}
                      placeholder="e.g. outdoor photo, landscape, clothed portrait"
                      class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                    />
                  </label>

                  <label class="flex flex-col gap-1 text-xs">
                    <span class="text-gray-600 dark:text-gray-400">Positive margin over negative</span>
                    <input
                      type="number"
                      min="0"
                      max="1"
                      step="0.005"
                      value={condition.negativeMargin ?? 0.01}
                      onchange={(event) => {
                        condition.negativeMargin = Number((event.currentTarget as HTMLInputElement).value) || 0;
                      }}
                      class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                    />
                  </label>
                </div>
              </div>
            {:else if condition.type === 'assetType'}
              <div class="flex gap-4 text-sm">
                {#each ['IMAGE', 'VIDEO'] as mediaType (mediaType)}
                  <label class="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={condition.assetTypes.includes(mediaType as 'IMAGE' | 'VIDEO')}
                      onchange={() => {
                        const typed = mediaType as 'IMAGE' | 'VIDEO';
                        if (condition.assetTypes.includes(typed)) {
                          if (condition.assetTypes.length > 1) {
                            condition.assetTypes = condition.assetTypes.filter((item) => item !== typed);
                          }
                        } else {
                          condition.assetTypes = [...condition.assetTypes, typed];
                        }
                      }}
                      class="size-4 accent-primary"
                    />
                    <span>{mediaType}</span>
                  </label>
                {/each}
              </div>
            {:else if condition.type === 'filename'}
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label class="flex flex-col gap-1 text-xs sm:col-span-2">
                  <span class="text-gray-600 dark:text-gray-400">Pattern</span>
                  <input
                    type="text"
                    bind:value={condition.pattern}
                    class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                  />
                </label>
                <label class="flex flex-col gap-1 text-xs">
                  <span class="text-gray-600 dark:text-gray-400">Match type</span>
                  <select
                    bind:value={condition.matchType}
                    class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                  >
                    <option value="contains">Contains</option>
                    <option value="startsWith">Starts with</option>
                    <option value="exact">Exact</option>
                    <option value="regex">Regex</option>
                  </select>
                </label>
                <div class="flex gap-4 text-xs sm:col-span-3">
                  <label class="inline-flex items-center gap-2">
                    <input type="checkbox" bind:checked={condition.usePath} class="size-3.5 accent-primary" />
                    <span>Match full folder path</span>
                  </label>
                  <label class="inline-flex items-center gap-2">
                    <input type="checkbox" bind:checked={condition.caseSensitive} class="size-3.5 accent-primary" />
                    <span>Case sensitive</span>
                  </label>
                </div>
              </div>
            {:else if condition.type === 'camera'}
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label class="flex flex-col gap-1 text-xs">
                  <span class="text-gray-600 dark:text-gray-400">Camera make (e.g. Apple, Sony)</span>
                  <input
                    type="text"
                    bind:value={condition.make}
                    class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                  />
                </label>
                <label class="flex flex-col gap-1 text-xs">
                  <span class="text-gray-600 dark:text-gray-400">Camera model (e.g. iPhone 15 Pro)</span>
                  <input
                    type="text"
                    bind:value={condition.model}
                    class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                  />
                </label>
              </div>
            {:else if condition.type === 'location'}
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label class="flex flex-col gap-1 text-xs">
                  <span class="text-gray-600 dark:text-gray-400">Country</span>
                  <input
                    type="text"
                    bind:value={condition.country}
                    class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                  />
                </label>
                <label class="flex flex-col gap-1 text-xs">
                  <span class="text-gray-600 dark:text-gray-400">State / Region</span>
                  <input
                    type="text"
                    bind:value={condition.state}
                    class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                  />
                </label>
                <label class="flex flex-col gap-1 text-xs">
                  <span class="text-gray-600 dark:text-gray-400">City</span>
                  <input
                    type="text"
                    bind:value={condition.city}
                    class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                  />
                </label>
              </div>
            {:else if condition.type === 'tag'}
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label class="flex flex-col gap-1 text-xs sm:col-span-2">
                  <span class="text-gray-600 dark:text-gray-400">Tag values (comma separated)</span>
                  <input
                    type="text"
                    value={condition.tagValues.join(', ')}
                    onchange={(event) => {
                      const parsed = parseCsv((event.currentTarget as HTMLInputElement).value);
                      if (parsed.length > 0) {
                        condition.tagValues = parsed;
                      }
                    }}
                    class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                  />
                </label>
                <label class="flex flex-col gap-1 text-xs">
                  <span class="text-gray-600 dark:text-gray-400">Mode</span>
                  <select
                    bind:value={condition.matchMode}
                    class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                  >
                    <option value="any">Has ANY tag</option>
                    <option value="all">Has ALL tags</option>
                    <option value="none">Missing tags</option>
                  </select>
                </label>
              </div>
            {:else if condition.type === 'ocrText'}
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label class="flex flex-col gap-1 text-xs sm:col-span-2">
                  <span class="text-gray-600 dark:text-gray-400">OCR text pattern</span>
                  <input
                    type="text"
                    bind:value={condition.pattern}
                    class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                  />
                </label>
                <label class="flex flex-col gap-1 text-xs">
                  <span class="text-gray-600 dark:text-gray-400">Match type</span>
                  <select
                    bind:value={condition.matchType}
                    class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                  >
                    <option value="contains">Contains</option>
                    <option value="regex">Regex</option>
                  </select>
                </label>
              </div>
            {:else if condition.type === 'favorite'}
              <label class="inline-flex items-center gap-2 text-sm">
                <input type="checkbox" bind:checked={condition.isFavorite} class="size-4 accent-primary" />
                <span>Asset is favorited</span>
              </label>
            {:else if condition.type === 'rating'}
              <div class="grid grid-cols-2 gap-3">
                <label class="flex flex-col gap-1 text-xs">
                  <span class="text-gray-600 dark:text-gray-400">Min rating (1-5)</span>
                  <input
                    type="number"
                    min="0"
                    max="5"
                    bind:value={condition.minRating}
                    class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                  />
                </label>
                <label class="flex flex-col gap-1 text-xs">
                  <span class="text-gray-600 dark:text-gray-400">Max rating (1-5)</span>
                  <input
                    type="number"
                    min="0"
                    max="5"
                    bind:value={condition.maxRating}
                    class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                  />
                </label>
              </div>
            {:else if condition.type === 'dimensions'}
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label class="flex flex-col gap-1 text-xs">
                  <span class="text-gray-600 dark:text-gray-400">Min width (px)</span>
                  <input
                    type="number"
                    min="1"
                    bind:value={condition.minWidth}
                    class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                  />
                </label>
                <label class="flex flex-col gap-1 text-xs">
                  <span class="text-gray-600 dark:text-gray-400">Min height (px)</span>
                  <input
                    type="number"
                    min="1"
                    bind:value={condition.minHeight}
                    class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                  />
                </label>
                <label class="flex flex-col gap-1 text-xs">
                  <span class="text-gray-600 dark:text-gray-400">Orientation</span>
                  <select
                    value={condition.orientation ?? ''}
                    onchange={(event) => {
                      const val = (event.currentTarget as HTMLSelectElement).value;
                      condition.orientation = (val || undefined) as 'landscape' | 'portrait' | 'square' | undefined;
                    }}
                    class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                  >
                    <option value="">Any</option>
                    <option value="landscape">Landscape</option>
                    <option value="portrait">Portrait</option>
                    <option value="square">Square</option>
                  </select>
                </label>
              </div>
            {/if}
          </div>
        {/each}
      </div>

      <div class="flex flex-col gap-3">
        <div class="flex items-center justify-between">
          <div>
            <h3 class="text-sm font-semibold text-gray-900 dark:text-gray-100">{$t('smart_workflow_actions')}</h3>
            <p class="text-xs text-gray-500 dark:text-gray-400">{$t('smart_workflow_actions_help')}</p>
          </div>
          <Button
            size="small"
            variant="outline"
            color="secondary"
            leadingIcon={mdiPlus}
            onclick={() => addAction('addToAlbum')}
          >
            {$t('add_action')}
          </Button>
        </div>

        {#each draft.actions as action, index (index)}
          <div
            class="flex flex-col gap-3 rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-950/60"
          >
            <div class="flex items-center justify-between gap-2">
              <select
                value={action.type}
                onchange={(event) =>
                  replaceActionType(index, (event.currentTarget as HTMLSelectElement).value as SmartAction['type'])}
                class="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-900 focus:border-primary focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
              >
                {#each actionTypes as option (option.value)}
                  <option value={option.value}>{option.label}</option>
                {/each}
              </select>

              {#if draft.actions.length > 1}
                <IconButton
                  icon={mdiDeleteOutline}
                  aria-label={$t('remove')}
                  size="small"
                  variant="ghost"
                  color="danger"
                  onclick={() => removeAction(index)}
                />
              {/if}
            </div>

            {#if action.type === 'addToAlbum'}
              <div class="flex flex-col gap-2">
                <label class="flex flex-col gap-1 text-xs">
                  <span class="text-gray-600 dark:text-gray-400">
                    Target album name (auto-created if it does not exist)
                  </span>
                  <input
                    type="text"
                    bind:value={action.albumName}
                    placeholder="e.g. 2025, Screenshots, Sensitive / NSFW"
                    class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                  />
                </label>
                <label class="inline-flex items-center gap-2 text-xs text-gray-600 dark:text-gray-400">
                  <input type="checkbox" bind:checked={action.syncAlbum} class="size-3.5 accent-primary" />
                  <span>Sync album (remove assets that no longer match when running on all assets)</span>
                </label>
              </div>
            {:else if action.type === 'addTags'}
              <label class="flex flex-col gap-1 text-xs">
                <span class="text-gray-600 dark:text-gray-400">Tags to add (comma separated, auto-created)</span>
                <input
                  type="text"
                  value={action.tags.join(', ')}
                  onchange={(event) => {
                    const parsed = parseCsv((event.currentTarget as HTMLInputElement).value);
                    if (parsed.length > 0) {
                      action.tags = parsed;
                    }
                  }}
                  placeholder="screenshot, nsfw, 2025"
                  class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                />
              </label>
            {:else if action.type === 'setSensitive'}
              <div class="flex flex-col gap-1">
                <label class="inline-flex items-center gap-2 text-sm">
                  <input type="checkbox" bind:checked={action.isSensitive} class="size-4 accent-amber-500" />
                  <span>Blur thumbnails across timeline and albums (Mark Sensitive)</span>
                </label>
                <p class="text-xs text-gray-500 dark:text-gray-400">
                  Manual overrides toggled in the Asset Info panel or with shortcut <kbd class="font-mono">B</kbd> are always
                  preserved.
                </p>
              </div>
            {:else if action.type === 'setFavorite'}
              <label class="inline-flex items-center gap-2 text-sm">
                <input type="checkbox" bind:checked={action.isFavorite} class="size-4 accent-primary" />
                <span>Mark matched assets as favorite</span>
              </label>
            {:else if action.type === 'setVisibility'}
              <select
                bind:value={action.visibility}
                class="w-48 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
              >
                <option value="archive">Move to Archive</option>
                <option value="timeline">Show in Timeline</option>
              </select>
            {/if}
          </div>
        {/each}
      </div>

      <div
        class="flex flex-col gap-3 rounded-xl border border-gray-200 bg-gray-50/70 p-4 dark:border-gray-800 dark:bg-gray-900/50"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="text-sm font-semibold text-gray-900 dark:text-gray-100">{$t('smart_workflow_live_preview')}</h3>
            <p class="text-xs text-gray-500 dark:text-gray-400">{$t('smart_workflow_live_preview_help')}</p>
          </div>
          <Button
            size="small"
            color="primary"
            variant="filled"
            leadingIcon={mdiMagnify}
            disabled={isPreviewing}
            onclick={() => void handlePreview()}
          >
            {isPreviewing ? $t('searching') : $t('preview_matches')}
          </Button>
        </div>

        {#if isPreviewing}
          <div class="flex items-center justify-center gap-2 py-6 text-sm text-gray-500">
            <LoadingSpinner />
            <span>Querying database across all assets...</span>
          </div>
        {:else if previewError}
          <div
            class="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300"
          >
            {previewError}
          </div>
        {:else if previewResult}
          <div class="flex flex-wrap items-center gap-2 text-xs">
            <Badge color="primary" size="small">
              {previewResult.totalMatches.toLocaleString()} matches
            </Badge>
            <Badge color="secondary" size="small">
              {previewResult.durationMs} ms
            </Badge>
            {#if previewResult.samples.length < previewResult.totalMatches}
              <span class="text-gray-500 dark:text-gray-400">
                Showing top {previewResult.samples.length} of {previewResult.totalMatches.toLocaleString()}
              </span>
            {/if}
          </div>

          {#if previewResult.samples.length > 0}
            <div class="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
              {#each previewResult.samples as sample (sample.id)}
                {@const shouldBlurSample = sample.isSensitive || isDraftSensitiveWorkflow}
                <div class="group relative aspect-square overflow-hidden rounded-lg bg-gray-200 dark:bg-gray-800">
                  <img
                    src={getAssetMediaUrl({
                      id: sample.id,
                      size: AssetMediaSize.Thumbnail,
                      cacheKey: sample.thumbhash ?? undefined,
                    })}
                    alt={sample.originalFileName}
                    class={[
                      'size-full object-cover transition-transform',
                      shouldBlurSample && 'scale-110 blur-xl brightness-75',
                    ]}
                    loading="lazy"
                  />
                  {#if shouldBlurSample}
                    <div class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/20">
                      <Icon icon={mdiEyeOffOutline} size="18" class="text-white" />
                    </div>
                  {/if}
                  {#if sample.similarityScore === null}
                    <div
                      class="absolute inset-x-1 bottom-1 truncate rounded-sm bg-black/65 px-1.5 py-0.5 text-[10px] text-white"
                    >
                      {sample.originalFileName}
                    </div>
                  {:else}
                    <div
                      class="absolute inset-x-1 bottom-1 truncate rounded-sm bg-black/70 px-1.5 py-0.5 font-mono text-[10px] text-white"
                    >
                      {sample.similarityScore.toFixed(3)}{sample.matchedPrompt ? ` · ${sample.matchedPrompt}` : ''}
                    </div>
                  {/if}
                </div>
              {/each}
            </div>
          {:else}
            <p class="py-3 text-xs text-gray-500 dark:text-gray-400">
              No assets matched these conditions. Try lowering the CLIP similarity threshold or widening the filters.
            </p>
          {/if}
        {/if}
      </div>
    </div>
  </ModalBody>

  <ModalFooter>
    <Button variant="ghost" color="secondary" onclick={onClose}>
      {$t('cancel')}
    </Button>
    <Button color="primary" disabled={isSaving} onclick={() => void handleSave()}>
      {isSaving ? $t('saving') : $t('save')}
    </Button>
  </ModalFooter>
</Modal>
