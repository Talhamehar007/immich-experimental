<script lang="ts">
  import LuminaLogo from '#lib/components/LuminaLogo.svelte';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { uploadManager } from '#lib/managers/upload-manager.svelte.ts';
  import { dragAndDropFilesStore } from '#lib/stores/drag-and-drop-files.store.ts';
  import { uploadAssetsStore } from '#lib/stores/upload.ts';
  import {
    captureDataTransferSnapshot,
    countSupportedFilesInSnapshot,
    hasDraggedFiles,
    resolveSnapshotFiles,
    streamFileBatchesFromSnapshot,
    type DragTransferSnapshot,
  } from '#lib/utils/drag-drop-files.ts';
  import { fileUploadHandler } from '#lib/utils/file-uploader.ts';
  import { isAlbumsRoute, isLockedFolderRoute } from '#lib/utils/navigation.ts';
  import { shouldIgnoreEvent, toastManager } from '@immich/ui';
  import { t } from 'svelte-i18n';
  import { fade } from 'svelte/transition';
  import { page } from '$app/state';

  let albumId = $derived(isAlbumsRoute(page.route?.id) ? page.params.albumId : undefined);
  let isInLockedFolder = $derived(isLockedFolderRoute(page.route.id));

  let dragDepth = $state(0);
  let isDraggingFiles = $state(false);
  let isInternalDrag = false;

  const resetDragState = () => {
    dragDepth = 0;
    isDraggingFiles = false;
  };

  const handleSnapshot = async (snapshot: DragTransferSnapshot) => {
    if (authManager.isSharedLink) {
      const files = await resolveSnapshotFiles(snapshot);
      if (files.length > 0) {
        dragAndDropFilesStore.set({ isDragging: true, files });
      }
      return;
    }

    const extensions = uploadManager.getExtensions();
    const targetAlbumId = albumId;
    const targetIsLocked = isInLockedFolder;

    let reportedTotal = 0;
    let discoveredCount = 0;
    let streamedCount = 0;

    const ensureReportedAtLeast = (target: number) => {
      if (target > reportedTotal) {
        uploadAssetsStore.addQueuedTotal(target - reportedTotal);
        reportedTotal = target;
      }
    };

    uploadAssetsStore.beginSession();
    try {
      const countPromise = countSupportedFilesInSnapshot(snapshot, extensions, (delta) => {
        discoveredCount += delta;
        ensureReportedAtLeast(discoveredCount);
      });

      for await (const batch of streamFileBatchesFromSnapshot(snapshot, {
        extensions,
        batchSize: 20,
        onUnsupported: (count, sampleName) => {
          const message =
            count === 1 && sampleName
              ? $t('unsupported_file_type', { values: { file: sampleName, type: '' } })
              : `Skipped ${count.toLocaleString()} unsupported files${sampleName ? ` (e.g. ${sampleName})` : ''}`;
          toastManager.warning(message, { timeout: 10_000 });
        },
      })) {
        streamedCount += batch.length;
        ensureReportedAtLeast(streamedCount);
        await fileUploadHandler({
          files: batch,
          albumId: targetAlbumId,
          isLockedAssets: targetIsLocked,
          fromBacklog: true,
        });
      }

      await countPromise;
      if (reportedTotal > streamedCount) {
        uploadAssetsStore.adjustBacklog(streamedCount - reportedTotal);
      }
    } finally {
      uploadAssetsStore.endSession();
    }
  };

  const onPaste = (event: ClipboardEvent) => {
    if (shouldIgnoreEvent(event)) {
      return;
    }

    const snapshot = captureDataTransferSnapshot(event.clipboardData);
    void handleSnapshot(snapshot);
  };

  const ondragstart = () => {
    isInternalDrag = true;
    resetDragState();
  };

  const ondragend = () => {
    isInternalDrag = false;
    resetDragState();
  };

  const ondragenter = (e: DragEvent) => {
    if (isInternalDrag || !hasDraggedFiles(e.dataTransfer)) {
      return;
    }

    e.preventDefault();
    dragDepth += 1;
    isDraggingFiles = true;
  };

  const ondragover = (e: DragEvent) => {
    if (isInternalDrag || !hasDraggedFiles(e.dataTransfer)) {
      return;
    }

    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
    if (!isDraggingFiles) {
      isDraggingFiles = true;
    }
  };

  const ondragleave = (e: DragEvent) => {
    if (isInternalDrag) {
      return;
    }

    dragDepth = Math.max(0, dragDepth - 1);
    const leftViewport =
      e.relatedTarget === null ||
      e.clientX <= 0 ||
      e.clientY <= 0 ||
      e.clientX >= window.innerWidth ||
      e.clientY >= window.innerHeight;

    if (dragDepth === 0 || leftViewport) {
      resetDragState();
    }
  };

  const ondrop = async (e: DragEvent) => {
    if (isInternalDrag) {
      isInternalDrag = false;
      resetDragState();
      return;
    }

    if (!hasDraggedFiles(e.dataTransfer)) {
      resetDragState();
      return;
    }

    e.preventDefault();
    resetDragState();

    const snapshot = captureDataTransferSnapshot(e.dataTransfer);
    await handleSnapshot(snapshot);
  };

  const onblur = () => {
    isInternalDrag = false;
    resetDragState();
  };

  const onkeydown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && isDraggingFiles) {
      resetDragState();
    }
  };
</script>

<svelte:window
  onpaste={onPaste}
  {ondragstart}
  {ondragend}
  {ondragenter}
  {ondragover}
  {ondragleave}
  {ondrop}
  {onblur}
  {onkeydown}
/>

{#if isDraggingFiles}
  <div
    class="pointer-events-none fixed inset-0 z-50 flex size-full flex-col items-center justify-center bg-gray-100/90 text-immich-dark-gray dark:bg-immich-dark-bg/90 dark:text-immich-gray"
    transition:fade={{ duration: 100 }}
  >
    <div class="pointer-events-none flex flex-col items-center">
      <LuminaLogo variant="icon" size="giant" class="m-12" />
      <div class="text-2xl">{$t('drop_files_to_upload')}</div>
    </div>
  </div>
{/if}
