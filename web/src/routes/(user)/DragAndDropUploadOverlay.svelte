<script lang="ts">
  import LuminaLogo from '#lib/components/LuminaLogo.svelte';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { dragAndDropFilesStore } from '#lib/stores/drag-and-drop-files.store.ts';
  import {
    captureDataTransferSnapshot,
    hasDraggedFiles,
    resolveSnapshotFiles,
  } from '#lib/utils/drag-drop-files.ts';
  import { fileUploadHandler } from '#lib/utils/file-uploader.ts';
  import { isAlbumsRoute, isLockedFolderRoute } from '#lib/utils/navigation.ts';
  import { shouldIgnoreEvent } from '@immich/ui';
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

  const handleFiles = async (files: File[]) => {
    if (files.length === 0) {
      return;
    }

    if (authManager.isSharedLink) {
      dragAndDropFilesStore.set({ isDragging: true, files });
    } else {
      await fileUploadHandler({ files, albumId, isLockedAssets: isInLockedFolder });
    }
  };

  const onPaste = (event: ClipboardEvent) => {
    if (shouldIgnoreEvent(event)) {
      return;
    }

    const snapshot = captureDataTransferSnapshot(event.clipboardData);
    void resolveSnapshotFiles(snapshot).then(handleFiles);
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
    const files = await resolveSnapshotFiles(snapshot);
    await handleFiles(files);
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
