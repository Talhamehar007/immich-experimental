<script lang="ts">
  import SettingInputField from '#lib/components/shared-components/settings/SettingInputField.svelte';
  import SettingSourceHint from '#lib/components/shared-components/settings/SettingSourceHint.svelte';
  import { SettingInputFieldType } from '#lib/constants.ts';
  import { createAdminConfigField } from '#lib/queries/config-admin.query.ts';
  import type { AdminConfigDto } from '@immich/sdk';
  import { Icon } from '@immich/ui';
  import { mdiCheckCircle, mdiChip, mdiCpu64Bit, mdiFlashOutline, mdiInformationOutline } from '@mdi/js';
  import { t } from 'svelte-i18n';
  import SettingSelect from './SettingSelect.svelte';

  type OcrEngineKind = 'apple-vision' | 'apple-vision-fast' | 'paddle-ocr';

  interface Props {
    ocrToEdit: AdminConfigDto['machineLearning']['ocr'];
    savedOcr: AdminConfigDto['machineLearning']['ocr'];
    disabled: boolean;
  }

  let { ocrToEdit = $bindable(), savedOcr, disabled }: Props = $props();

  const modelField = createAdminConfigField(() => 'machineLearning.ocr.modelName');
  const isModelDisabled = $derived(disabled || modelField.isLocked);

  const paddleModels = [
    {
      text: 'PP-OCRv6_medium — Highest accuracy multilingual (CJK, English, Latin)',
      value: 'PP-OCRv6_medium',
    },
    {
      text: 'PP-OCRv6_small — Balanced multilingual (CJK, English, Latin)',
      value: 'PP-OCRv6_small',
    },
    {
      text: 'PP-OCRv6_tiny — Lightweight multilingual (Chinese, English, Latin)',
      value: 'PP-OCRv6_tiny',
    },
    {
      text: 'PP-OCRv5_server — Server-grade (Chinese, Japanese, English)',
      value: 'PP-OCRv5_server',
    },
    {
      text: 'PP-OCRv5_mobile — Default cross-platform (Chinese, Japanese, English)',
      value: 'PP-OCRv5_mobile',
    },
    {
      text: 'EN__PP-OCRv5_mobile — English-only pack',
      value: 'EN__PP-OCRv5_mobile',
    },
    {
      text: 'LATIN__PP-OCRv5_mobile — Latin script languages pack',
      value: 'LATIN__PP-OCRv5_mobile',
    },
    {
      text: 'KOREAN__PP-OCRv5_mobile — Korean & English pack',
      value: 'KOREAN__PP-OCRv5_mobile',
    },
    {
      text: 'ESLAV__PP-OCRv5_mobile — Russian, Belarusian, Ukrainian & English pack',
      value: 'ESLAV__PP-OCRv5_mobile',
    },
    {
      text: 'EL__PP-OCRv5_mobile — Greek & English pack',
      value: 'EL__PP-OCRv5_mobile',
    },
    {
      text: 'TH__PP-OCRv5_mobile — Thai & English pack',
      value: 'TH__PP-OCRv5_mobile',
    },
  ];

  const isVisionModel = (name: string) => {
    const normalized = name.trim().toLowerCase();
    return ['apple-vision', 'apple-vision-accurate', 'apple-vision-fast'].includes(normalized);
  };

  let lastPaddleModel = $state('PP-OCRv5_mobile');

  $effect(() => {
    if (!isVisionModel(ocrToEdit.modelName) && ocrToEdit.modelName) {
      lastPaddleModel = ocrToEdit.modelName;
    }
  });

  const activeEngine: OcrEngineKind = $derived.by(() => {
    const normalized = ocrToEdit.modelName.trim().toLowerCase();
    if (normalized === 'apple-vision' || normalized === 'apple-vision-accurate') {
      return 'apple-vision';
    }
    if (normalized === 'apple-vision-fast') {
      return 'apple-vision-fast';
    }
    return 'paddle-ocr';
  });

  const isUsingVision = $derived(activeEngine !== 'paddle-ocr');
  const isModelEdited = $derived(ocrToEdit.modelName !== savedOcr.modelName);

  const selectEngine = (engine: OcrEngineKind) => {
    if (isModelDisabled) {
      return;
    }
    if (engine === 'apple-vision') {
      ocrToEdit.modelName = 'apple-vision';
    } else if (engine === 'apple-vision-fast') {
      ocrToEdit.modelName = 'apple-vision-fast';
    } else {
      ocrToEdit.modelName = lastPaddleModel || 'PP-OCRv5_mobile';
    }
  };

  const engineCards: Array<{
    id: OcrEngineKind;
    title: string;
    badge: string;
    badgeTone: string;
    icon: string;
    summary: string;
    specs: string;
  }> = [
    {
      id: 'apple-vision',
      title: 'Apple Vision ANE (Accurate)',
      badge: 'Recommended · ANE',
      badgeTone: 'bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/30',
      icon: mdiChip,
      summary: 'Native macOS Live Text engine with handwriting, rotated text, and automatic multi-language detection.',
      specs: 'Single-pass ANE · 0 MB download · Auto-fallback',
    },
    {
      id: 'apple-vision-fast',
      title: 'Apple Vision ANE (Fast)',
      badge: 'Ultra-Fast',
      badgeTone: 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30',
      icon: mdiFlashOutline,
      summary: 'High-throughput single-pass scanner optimized for massive photo imports and desktop screenshots.',
      specs: '~20 ms/photo · 0 MB download · Zero graph warm-up',
    },
    {
      id: 'paddle-ocr',
      title: 'PaddleOCR (ONNX)',
      badge: 'Cross-Platform',
      badgeTone: 'bg-neutral-500/15 text-neutral-600 dark:text-neutral-300 border-neutral-500/25',
      icon: mdiCpu64Bit,
      summary: 'Two-stage ONNX detection & recognition with selectable v6/v5 tiers and regional language packs.',
      specs: 'CoreML / CPU · Customizable resolution & thresholds',
    },
  ];
</script>

<div class="flex flex-col gap-5">
  <div class="flex flex-col gap-2">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div>
        <div class="flex items-center gap-2">
          <span class="text-sm font-medium text-immich-primary dark:text-immich-dark-primary">
            {$t('admin.machine_learning_ocr_model')}
          </span>
          {#if isModelEdited}
            <span
              class="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-300"
            >
              Unsaved
            </span>
          {/if}
        </div>
        <p class="mt-0.5 text-xs text-neutral-600 dark:text-neutral-400">
          Choose the OCR engine. Apple Vision runs natively on Apple Silicon Neural Engine and falls back to PaddleOCR
          on non-macOS hosts.
        </p>
      </div>
    </div>

    <div
      role="radiogroup"
      aria-label={$t('admin.machine_learning_ocr_model')}
      class="grid grid-cols-1 gap-3 md:grid-cols-3"
    >
      {#each engineCards as card (card.id)}
        {const selected = $derived(activeEngine === card.id)}
        <button
          type="button"
          role="radio"
          aria-checked={selected}
          disabled={isModelDisabled}
          onclick={() => selectEngine(card.id)}
          class={[
            'group relative flex flex-col justify-between gap-3 rounded-xl border p-4 text-start transition-all duration-150 focus-visible:ring-2 focus-visible:ring-immich-primary focus-visible:outline-none',
            selected
              ? 'border-immich-primary bg-immich-primary/8 shadow-sm dark:border-immich-dark-primary dark:bg-immich-dark-primary/12'
              : 'border-neutral-200 bg-white/70 hover:border-neutral-300 hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-900/60 dark:hover:border-neutral-700 dark:hover:bg-neutral-900',
            isModelDisabled && 'cursor-not-allowed opacity-55',
          ]}
        >
          <div class="flex flex-col gap-2.5">
            <div class="flex items-start justify-between gap-2">
              <div
                class={[
                  'flex size-9 shrink-0 items-center justify-center rounded-lg border',
                  selected
                    ? 'border-immich-primary/30 bg-immich-primary/15 text-immich-primary dark:border-immich-dark-primary/30 dark:bg-immich-dark-primary/20 dark:text-immich-dark-primary'
                    : 'border-neutral-200 bg-neutral-100 text-neutral-600 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-300',
                ]}
              >
                <Icon icon={card.icon} size="20" />
              </div>

              <div class="flex items-center gap-1.5">
                <span
                  class={`rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-wide ${card.badgeTone}`}
                >
                  {card.badge}
                </span>
                {#if selected}
                  <Icon
                    icon={mdiCheckCircle}
                    size="18"
                    class="shrink-0 text-immich-primary dark:text-immich-dark-primary"
                  />
                {/if}
              </div>
            </div>

            <div>
              <div class="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                {card.title}
              </div>
              <p class="mt-1 text-xs/relaxed text-neutral-600 dark:text-neutral-400">
                {card.summary}
              </p>
            </div>
          </div>

          <div
            class="border-t border-neutral-200/70 pt-2 text-[11px] font-medium text-neutral-500 dark:border-neutral-800 dark:text-neutral-400"
          >
            {card.specs}
          </div>
        </button>
      {/each}
    </div>

    <SettingSourceHint field={modelField.field} />
  </div>

  {#if isUsingVision}
    <div
      class="flex items-start gap-2.5 rounded-xl border border-sky-500/20 bg-sky-500/8 px-3.5 py-2.5 text-xs text-sky-900 dark:border-sky-400/20 dark:bg-sky-400/10 dark:text-sky-200"
    >
      <Icon icon={mdiInformationOutline} size="18" class="mt-0.5 shrink-0 text-sky-500 dark:text-sky-300" />
      <span>
        Apple Vision handles detection, orientation, and language detection in a single native pass. Separate detection
        score and ONNX canvas resolution settings are not required.
      </span>
    </div>

    <div
      class="flex flex-col gap-2 rounded-xl border border-neutral-200 bg-neutral-50/70 p-4 dark:border-neutral-800 dark:bg-neutral-900/50"
    >
      <div class="flex items-center justify-between gap-2">
        <label
          for="vision-min-recognition-range"
          class="text-sm font-medium text-immich-primary dark:text-immich-dark-primary"
        >
          {$t('admin.machine_learning_ocr_min_recognition_score')}
        </label>
        <span
          class="rounded-md bg-neutral-200/80 px-2 py-0.5 font-mono text-xs font-semibold text-neutral-800 tabular-nums dark:bg-neutral-800 dark:text-neutral-200"
        >
          {Math.round(ocrToEdit.minRecognitionScore * 100)}%
        </span>
      </div>
      <p class="text-xs text-neutral-600 dark:text-neutral-400">
        {$t('admin.machine_learning_ocr_min_score_recognition_description')}
      </p>
      <div class="mt-1 flex items-center gap-4">
        <input
          id="vision-min-recognition-range"
          type="range"
          min="0.1"
          max="1"
          step="0.05"
          {disabled}
          bind:value={ocrToEdit.minRecognitionScore}
          class="h-1.5 w-full cursor-pointer accent-immich-primary disabled:cursor-not-allowed disabled:opacity-50"
        />
        <input
          aria-label={$t('admin.machine_learning_ocr_min_recognition_score')}
          type="number"
          min="0.1"
          max="1"
          step="0.05"
          {disabled}
          bind:value={ocrToEdit.minRecognitionScore}
          class="immich-form-input w-20 text-center text-xs tabular-nums"
        />
      </div>
    </div>
  {:else}
    <div
      class="flex flex-col gap-4 rounded-xl border border-neutral-200 bg-neutral-50/70 p-4 dark:border-neutral-800 dark:bg-neutral-900/50"
    >
      <SettingSelect
        label="PaddleOCR Model & Language Pack"
        desc={$t('admin.machine_learning_ocr_model_description')}
        name="ocr-model"
        key="machineLearning.ocr.modelName"
        bind:value={ocrToEdit.modelName}
        options={paddleModels}
        disabled={isModelDisabled}
        isEdited={isModelEdited}
      />

      <div class="grid grid-cols-1 gap-4 md:grid-cols-3">
        <SettingInputField
          inputType={SettingInputFieldType.NUMBER}
          label={$t('admin.machine_learning_ocr_min_detection_score')}
          description={$t('admin.machine_learning_ocr_min_detection_score_description')}
          key="machineLearning.ocr.minDetectionScore"
          bind:value={ocrToEdit.minDetectionScore}
          step="0.1"
          min={0.1}
          max={1}
          {disabled}
          isEdited={ocrToEdit.minDetectionScore !== savedOcr.minDetectionScore}
        />

        <SettingInputField
          inputType={SettingInputFieldType.NUMBER}
          label={$t('admin.machine_learning_ocr_min_recognition_score')}
          description={$t('admin.machine_learning_ocr_min_score_recognition_description')}
          key="machineLearning.ocr.minRecognitionScore"
          bind:value={ocrToEdit.minRecognitionScore}
          step="0.1"
          min={0.1}
          max={1}
          {disabled}
          isEdited={ocrToEdit.minRecognitionScore !== savedOcr.minRecognitionScore}
        />

        <SettingInputField
          inputType={SettingInputFieldType.NUMBER}
          label={$t('admin.machine_learning_ocr_max_resolution')}
          description={$t('admin.machine_learning_ocr_max_resolution_description')}
          key="machineLearning.ocr.maxResolution"
          bind:value={ocrToEdit.maxResolution}
          min={1}
          {disabled}
          isEdited={ocrToEdit.maxResolution !== savedOcr.maxResolution}
        />
      </div>
    </div>
  {/if}
</div>
