<script lang="ts">
  import { ocrManager } from '#lib/stores/ocr.svelte.ts';
  import { formatOcrTextForCopy } from '#lib/utils/ocr-utils.ts';
  import type { AssetOcrResponseDto } from '@immich/sdk';
  import { Icon, toastManager } from '@immich/ui';
  import { mdiCheck, mdiContentCopy, mdiTextRecognition } from '@mdi/js';
  import { onDestroy } from 'svelte';
  import { t } from 'svelte-i18n';

  type Props = {
    ocrData?: AssetOcrResponseDto[];
  };

  let { ocrData = [] }: Props = $props();
  let copied = $state(false);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;

  const resetCopied = () => {
    if (copiedTimer) {
      clearTimeout(copiedTimer);
      copiedTimer = undefined;
    }
    copied = false;
  };

  $effect(() => {
    void ocrData;
    resetCopied();
  });

  onDestroy(resetCopied);

  const handleCopyAll = async () => {
    const text = formatOcrTextForCopy(ocrData);
    if (!text) {
      return;
    }

    try {
      await navigator.clipboard.writeText(text);
      copied = true;
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => {
        copiedTimer = undefined;
        copied = false;
      }, 1800);
      toastManager.info($t('copied_to_clipboard'));
    } catch {
      toastManager.danger($t('errors.unable_to_copy_to_clipboard'));
    }
  };
</script>

<div
  class={[
    'flex items-center gap-1 rounded-full border p-1 shadow-xl backdrop-blur-xl transition-all duration-200',
    ocrManager.showOverlay
      ? 'border-sky-400/35 bg-neutral-950/85'
      : 'border-white/15 bg-neutral-950/65 hover:border-white/25 hover:bg-neutral-950/80',
  ]}
>
  {#if ocrManager.showOverlay && ocrData.length > 0}
    <button
      type="button"
      onclick={handleCopyAll}
      class="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-neutral-100 transition-colors hover:bg-white/12 focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-none"
      data-testid="ocr-copy-all"
    >
      <Icon icon={copied ? mdiCheck : mdiContentCopy} size="15" class={copied ? 'text-emerald-400' : 'text-sky-300'} />
      <span>{copied ? 'Copied' : 'Copy all'}</span>
    </button>
    <div class="h-4 w-px bg-white/15"></div>
  {/if}

  <button
    type="button"
    title={ocrManager.showOverlay ? $t('hide_text_recognition') : $t('show_text_recognition')}
    aria-label={$t('text_recognition')}
    aria-pressed={ocrManager.showOverlay}
    onclick={() => ocrManager.toggleOcrBoundingBox()}
    class={[
      'flex size-9 items-center justify-center rounded-full transition-all duration-150 focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-none',
      ocrManager.showOverlay
        ? 'bg-sky-500 text-white shadow-sm hover:bg-sky-400'
        : 'text-white/90 hover:bg-white/15 hover:text-white',
    ]}
  >
    <Icon icon={mdiTextRecognition} size="20" />
  </button>
</div>
