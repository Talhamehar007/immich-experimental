<script lang="ts">
  import { mediaQueryManager } from '#lib/stores/media-query-manager.svelte.ts';
  import { calculateBoundingBoxMatrix, calculateFittedFontSize, type OcrBox } from '#lib/utils/ocr-utils.ts';

  type Props = {
    ocrBox: OcrBox;
  };

  let { ocrBox }: Props = $props();

  const isTouch = $derived(mediaQueryManager.pointerCoarse);
  const dimensions = $derived(calculateBoundingBoxMatrix(ocrBox.points));

  const transform = $derived(`matrix3d(${dimensions.matrix.join(',')})`);
  const fontSize = $derived(
    calculateFittedFontSize(ocrBox.text, dimensions.width, dimensions.height, ocrBox.verticalMode) + 'px',
  );

  const selectBoxText = (event: Event) => {
    const target = event.currentTarget as HTMLElement;
    requestAnimationFrame(() => {
      const selection = globalThis.getSelection();
      if (selection) {
        selection.selectAllChildren(target);
      }
    });
  };

  const verticalStyle = $derived.by(() => {
    switch (ocrBox.verticalMode) {
      case 'cjk': {
        return 'writing-mode: vertical-rl;';
      }
      case 'rotated': {
        return 'writing-mode: vertical-rl; text-orientation: sideways;';
      }
      default: {
        return '';
      }
    }
  });
</script>

<div
  class={[
    'ocr-live-text-box absolute top-0 left-0 flex items-center justify-center rounded-[3px]',
    'pointer-events-auto cursor-text text-transparent transition-colors duration-150',
    'bg-sky-300/[0.09] shadow-[inset_0_0_0_1px_rgba(125,211,252,0.22)]',
    'hover:z-1 hover:bg-sky-400/[0.20] hover:shadow-[inset_0_0_0_1px_rgba(56,189,248,0.55)]',
    'focus-visible:z-1 focus-visible:bg-sky-400/[0.24] focus-visible:shadow-[inset_0_0_0_1.5px_rgba(56,189,248,0.85)] focus-visible:outline-none',
    isTouch ? 'select-all' : 'select-text',
    ocrBox.verticalMode === 'none' ? 'px-0.5 whitespace-nowrap' : 'py-0.5',
  ]}
  style="font-size: {fontSize}; width: {dimensions.width}px; height: {dimensions.height}px; transform: {transform}; transform-origin: 0 0; touch-action: none; {verticalStyle}"
  data-testid="ocr-box"
  data-overlay-interactive
  tabindex="0"
  role="button"
  aria-label={ocrBox.text}
  onselectstart={isTouch ? selectBoxText : undefined}
  ondblclick={selectBoxText}
>
  {ocrBox.text}
</div>

<style>
  .ocr-live-text-box::selection {
    background: rgba(56, 189, 248, 0.42);
    color: transparent;
  }
</style>
