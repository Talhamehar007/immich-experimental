import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { uploadManager } from '#lib/managers/upload-manager.svelte.ts';
import { addAssetsToAlbumsMutation } from '#lib/queries/album.query.ts';
import { checkBulkUploadMutation } from '#lib/queries/asset.query.ts';
import { executeMutation } from '#lib/queries/client.ts';
import { uploadAssetsStore } from '#lib/stores/upload.ts';
import { UploadState } from '#lib/types.ts';
import { ApiError, uploadRequest } from '#lib/utils.ts';
import { getDroppedFilePath, isIgnoredSystemFile, isSupportedFileName } from '#lib/utils/drag-drop-files.ts';
import { ExecutorQueue } from '#lib/utils/executor-queue.ts';
import { asQueryString } from '#lib/utils/shared-links.ts';
import {
  AssetMediaStatus,
  AssetUploadAction,
  AssetVisibility,
  getBaseUrl,
  type AssetMediaResponseDto,
} from '@immich/sdk';
import { toastManager } from '@immich/ui';
import { tick } from 'svelte';
import { t } from 'svelte-i18n';
import { get } from 'svelte/store';
import { handleError } from './handle-error';

export const uploadExecutionQueue = new ExecutorQueue({ concurrency: 2 });

type FilePickerParam = { multiple?: boolean; extensions?: string[] };
type FileUploadParam = { multiple?: boolean; albumId?: string };

export const openFilePicker = async (options: FilePickerParam = {}) => {
  const { multiple = true, extensions } = options;

  return new Promise<File[]>((resolve, reject) => {
    try {
      const fileSelector = document.createElement('input');

      fileSelector.type = 'file';
      fileSelector.multiple = multiple;

      if (extensions) {
        fileSelector.accept = extensions.join(',');
      }

      fileSelector.addEventListener(
        'change',
        (e: Event) => {
          fileSelector.remove();

          const target = e.target as HTMLInputElement;
          if (!target.files) {
            return;
          }

          const files = Array.from(target.files);
          resolve(files);
        },
        { passive: true },
      );

      fileSelector.addEventListener('cancel', () => fileSelector.remove(), { passive: true });

      // Safari requires the file selector to be mounted
      fileSelector.hidden = true;
      document.body.append(fileSelector);
      fileSelector.click();
    } catch (error) {
      console.log('Error selecting file', error);
      reject(error);
    }
  });
};

export const openFileUploadDialog = async (options: FileUploadParam = {}) => {
  const { albumId, multiple = true } = options;
  const extensions = uploadManager.getExtensions();
  const files = await openFilePicker({
    multiple,
    extensions,
  });

  return fileUploadHandler({ files, albumId });
};

type FileUploadHandlerParams = Omit<FileUploaderParams, 'deviceAssetId' | 'assetFile'> & {
  files: File[];
  fromBacklog?: boolean;
};

const UPLOAD_CHUNK_SIZE = 25;
const MAX_INDIVIDUAL_UNSUPPORTED_TOASTS = 3;

export const fileUploadHandler = async ({
  files,
  albumId,
  isLockedAssets = false,
  fromBacklog = false,
}: FileUploadHandlerParams): Promise<string[]> => {
  const extensions = uploadManager.getExtensions();
  const accepted: Array<{ id: string; file: File; albumId?: string }> = [];
  const unsupported: File[] = [];
  const seenIds = new Map<string, number>();

  for (const file of files) {
    if (isIgnoredSystemFile(file.name)) {
      continue;
    }
    if (isSupportedFileName(file.name, extensions)) {
      const baseId = getDeviceAssetId(file);
      const count = seenIds.get(baseId) ?? 0;
      seenIds.set(baseId, count + 1);
      const id = count > 0 ? `${baseId}-${count}` : baseId;
      accepted.push({ id, file, albumId });
    } else {
      unsupported.push(file);
    }
  }

  if (unsupported.length > 0 && unsupported.length <= MAX_INDIVIDUAL_UNSUPPORTED_TOASTS) {
    for (const file of unsupported) {
      toastManager.warning(get(t)('unsupported_file_type', { values: { file: file.name, type: file.type } }), {
        timeout: 10_000,
      });
    }
  } else if (unsupported.length > MAX_INDIVIDUAL_UNSUPPORTED_TOASTS) {
    toastManager.warning(
      `Skipped ${unsupported.length.toLocaleString()} unsupported files (e.g. ${unsupported[0].name})`,
      { timeout: 10_000 },
    );
  }

  if (accepted.length === 0) {
    return [];
  }

  const useBacklog = fromBacklog || accepted.length > UPLOAD_CHUNK_SIZE;
  if (!fromBacklog && useBacklog) {
    uploadAssetsStore.addQueuedTotal(accepted.length);
  }

  const uploadedIds: string[] = [];
  uploadAssetsStore.beginSession();
  try {
    for (let offset = 0; offset < accepted.length; offset += UPLOAD_CHUNK_SIZE) {
      const chunk = accepted.slice(offset, offset + UPLOAD_CHUNK_SIZE);
      uploadAssetsStore.addItems(chunk, { fromBacklog: useBacklog });

      const promises = chunk.map(({ id: deviceAssetId, file }) =>
        uploadExecutionQueue.addTask(() => fileUploader({ deviceAssetId, assetFile: file, albumId, isLockedAssets })),
      );

      const results = await Promise.all(promises);
      for (const result of results) {
        if (result) {
          uploadedIds.push(result);
        }
      }
    }
  } finally {
    uploadAssetsStore.endSession();
  }

  return uploadedIds;
};

function getDeviceAssetId(asset: File) {
  const relativePath = getDroppedFilePath(asset);
  const pathPrefix = relativePath ? `${relativePath}-` : '';
  return `web-${pathPrefix}${asset.name}-${asset.size}-${asset.lastModified}`;
}

const HASH_STALL_TIMEOUT_MS = 30_000;
const WORKER_IDLE_TIMEOUT_MS = 30_000;
const MAX_IDLE_HASH_WORKERS = 2;
const MAX_UPLOAD_RETRIES = 2;
const UPLOAD_RETRY_DELAYS_MS = [600, 1800];
const RETRYABLE_HTTP_STATUSES = new Set([408, 429, 502, 503, 504]);

const idleHashWorkers: Array<{ worker: Worker; timer: ReturnType<typeof setTimeout> }> = [];

function acquireHashWorker(): Worker {
  const entry = idleHashWorkers.pop();
  if (entry) {
    clearTimeout(entry.timer);
    return entry.worker;
  }
  return new Worker(new URL('../workers/hash-file.ts', import.meta.url), { type: 'module' });
}

function releaseHashWorker(worker: Worker) {
  if (idleHashWorkers.length >= MAX_IDLE_HASH_WORKERS) {
    worker.terminate();
    return;
  }
  const timer = setTimeout(() => {
    const index = idleHashWorkers.findIndex((entry) => entry.worker === worker);
    if (index !== -1) {
      idleHashWorkers.splice(index, 1);
    }
    worker.terminate();
  }, WORKER_IDLE_TIMEOUT_MS);
  idleHashWorkers.push({ worker, timer });
}

function hashFile(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const worker = acquireHashWorker();
    let timer: ReturnType<typeof setTimeout>;

    const cleanup = (terminate: boolean) => {
      clearTimeout(timer);
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      if (terminate) {
        worker.terminate();
      } else {
        releaseHashWorker(worker);
      }
    };

    const resetStallTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        cleanup(true);
        reject(new Error('Hashing stalled'));
      }, HASH_STALL_TIMEOUT_MS);
    };

    const onMessage = ({ data }: MessageEvent<{ result?: string; error?: string; progress?: number }>) => {
      if (typeof data.progress === 'number') {
        resetStallTimer();
        return;
      }

      if (data.error) {
        cleanup(true);
        reject(new Error(data.error));
      } else {
        cleanup(false);
        resolve(data.result!);
      }
    };

    const onError = (event: ErrorEvent) => {
      cleanup(true);
      reject(new Error(event.message));
    };

    resetStallTimer();
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    worker.postMessage(file);
  });
}

function isRetryableUploadError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return RETRYABLE_HTTP_STATUSES.has(error.statusCode);
  }
  return typeof ProgressEvent !== 'undefined' && error instanceof ProgressEvent;
}

async function uploadWithRetry(
  url: string,
  formData: FormData,
  deviceAssetId: string,
  unableToUploadMessage: string,
): Promise<AssetMediaResponseDto> {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await uploadRequest<AssetMediaResponseDto>({
        url,
        data: formData,
        onUploadProgress: (event) => uploadAssetsStore.updateProgress(deviceAssetId, event.loaded, event.total),
      });

      if (![200, 201].includes(response.status)) {
        throw new Error(unableToUploadMessage);
      }

      return response.data;
    } catch (error) {
      if (attempt >= MAX_UPLOAD_RETRIES || !isRetryableUploadError(error)) {
        throw error;
      }
      const delay = UPLOAD_RETRY_DELAYS_MS[attempt] ?? 1800;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

type FileUploaderParams = {
  assetFile: File;
  albumId?: string;
  replaceAssetId?: string;
  isLockedAssets?: boolean;
  // TODO rework the asset uploader and remove this
  deviceAssetId: string;
};

// TODO: should probably use the @api SDK
async function fileUploader({
  assetFile,
  deviceAssetId,
  albumId,
  isLockedAssets = false,
}: FileUploaderParams): Promise<string | undefined> {
  const fileCreatedAt = new Date(assetFile.lastModified).toISOString();
  const $t = get(t);
  const wasInitiallyLoggedIn = !!authManager.authenticated;

  uploadAssetsStore.markStarted(deviceAssetId);

  try {
    let responseData: { id: string; status: AssetMediaStatus; isTrashed?: boolean } | undefined;
    if (!authManager.isSharedLink) {
      uploadAssetsStore.updateItem(deviceAssetId, { message: $t('asset_hashing') });
      await tick();
      const onError = (error: unknown) => console.error(`Error calculating sha1 file=${assetFile.name})`, error);
      const checksum = await hashFile(assetFile).catch(onError);
      const response = checksum
        ? await executeMutation(
            checkBulkUploadMutation,
            [{ assetBulkUploadCheckDto: { assets: [{ id: assetFile.name, checksum }] } }],
            { onError },
          )
        : undefined;
      const checkUploadResult = response?.results[0];
      if (checkUploadResult?.action === AssetUploadAction.Reject && checkUploadResult.assetId) {
        responseData = {
          status: AssetMediaStatus.Duplicate,
          id: checkUploadResult.assetId,
          isTrashed: checkUploadResult.isTrashed,
        };
      }
    }

    if (!responseData) {
      const formData = new FormData();
      for (const [key, value] of Object.entries({
        fileCreatedAt,
        fileModifiedAt: new Date(assetFile.lastModified).toISOString(),
        isFavorite: 'false',
        assetData: assetFile,
      })) {
        formData.append(key, value);
      }

      if (isLockedAssets) {
        formData.append('visibility', AssetVisibility.Locked);
      }

      const queryParams = asQueryString(authManager.params);
      const uploadUrl = getBaseUrl() + '/assets' + (queryParams ? `?${queryParams}` : '');

      uploadAssetsStore.updateItem(deviceAssetId, { message: $t('asset_uploading') });
      responseData = await uploadWithRetry(uploadUrl, formData, deviceAssetId, $t('errors.unable_to_upload_file'));
    }

    if (responseData.status === AssetMediaStatus.Duplicate) {
      uploadAssetsStore.track('duplicate');
    } else {
      uploadAssetsStore.track('success');
    }

    if (albumId && !authManager.isSharedLink) {
      uploadAssetsStore.updateItem(deviceAssetId, { message: $t('asset_adding_to_album') });
      await executeMutation(() => addAssetsToAlbumsMutation({ notify: false }), {
        albumIds: [albumId],
        assetIds: [responseData.id],
      });
      uploadAssetsStore.updateItem(deviceAssetId, { message: $t('asset_added_to_album') });
    }

    uploadAssetsStore.updateItem(deviceAssetId, {
      state: responseData.status === AssetMediaStatus.Duplicate ? UploadState.DUPLICATED : UploadState.DONE,
      assetId: responseData.id,
      isTrashed: responseData.isTrashed,
    });

    if (responseData.status !== AssetMediaStatus.Duplicate) {
      setTimeout(() => {
        uploadAssetsStore.removeItem(deviceAssetId);
      }, 1000);
    }

    return responseData.id;
  } catch (error) {
    // If the user store no longer holds a user, it means they have logged out
    // In this case don't bother reporting any errors.
    if (wasInitiallyLoggedIn && !authManager.authenticated) {
      return;
    }

    const errorMessage = handleError(error, $t('errors.unable_to_upload_file'));
    uploadAssetsStore.track('error');
    uploadAssetsStore.updateItem(deviceAssetId, { state: UploadState.ERROR, error: errorMessage });
    return;
  }
}
