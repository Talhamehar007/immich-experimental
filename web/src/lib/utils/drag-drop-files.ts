const TRAVERSAL_YIELD_INTERVAL = 25;
const MAX_DIRECTORY_DEPTH = 32;
const DEFAULT_STREAM_BATCH_SIZE = 20;

const IGNORED_FILE_NAMES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);

export const isIgnoredSystemFile = (name: string): boolean => {
  const lower = name.toLowerCase();
  return IGNORED_FILE_NAMES.has(lower) || lower.startsWith('._');
};

export const isSupportedFileName = (name: string, extensions?: string[]): boolean => {
  if (!extensions || extensions.length === 0) {
    return true;
  }
  const lower = name.toLowerCase();
  return extensions.some((extension) => lower.endsWith(extension));
};

const isFileSystemDirectoryEntry = (entry?: FileSystemEntry | null): entry is FileSystemDirectoryEntry =>
  !!entry && entry.isDirectory;

const isFileSystemFileEntry = (entry?: FileSystemEntry | null): entry is FileSystemFileEntry => !!entry && entry.isFile;

const droppedFilePaths = new WeakMap<File, string>();

export const getDroppedFilePath = (file: File): string => droppedFilePaths.get(file) ?? file.webkitRelativePath;

const getFileFromFileSystemEntry = (fileSystemFileEntry: FileSystemFileEntry): Promise<File | null> =>
  new Promise((resolve) => {
    try {
      fileSystemFileEntry.file(
        (file) => {
          if (fileSystemFileEntry.fullPath) {
            droppedFilePaths.set(file, fileSystemFileEntry.fullPath.replace(/^\/+/, ''));
          }
          resolve(file);
        },
        () => resolve(null),
      );
    } catch {
      resolve(null);
    }
  });

const readEntriesAsync = (reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> =>
  new Promise((resolve) => {
    try {
      reader.readEntries(resolve, () => resolve([]));
    } catch {
      resolve([]);
    }
  });

type TraversalWorkItem =
  | { kind: 'entry'; entry: FileSystemEntry; depth: number }
  | { kind: 'reader'; reader: FileSystemDirectoryReader; depth: number };

const createDirectoryReaderSafe = (dirEntry: FileSystemDirectoryEntry): FileSystemDirectoryReader | null => {
  try {
    return dirEntry.createReader();
  } catch {
    return null;
  }
};

const yieldToEventLoop = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export type DragTransferSnapshot = {
  entries: FileSystemEntry[];
  directFiles: File[];
  fallbackFiles: File[];
};

export type StreamFileBatchOptions = {
  extensions?: string[];
  batchSize?: number;
  onUnsupported?: (count: number, sampleName?: string) => void;
};

export async function* streamFileBatchesFromSnapshot(
  snapshot: DragTransferSnapshot,
  options: StreamFileBatchOptions = {},
): AsyncGenerator<File[]> {
  const { extensions, batchSize = DEFAULT_STREAM_BATCH_SIZE, onUnsupported } = options;
  let unsupportedCount = 0;
  let sampleUnsupported: string | undefined;
  let yieldedAny = false;
  let batch: File[] = [];

  const recordUnsupported = (name: string) => {
    unsupportedCount += 1;
    sampleUnsupported ??= name;
  };

  for (const file of snapshot.directFiles) {
    if (isIgnoredSystemFile(file.name)) {
      continue;
    }
    if (!isSupportedFileName(file.name, extensions)) {
      recordUnsupported(file.name);
      continue;
    }
    batch.push(file);
    if (!(batch.length >= batchSize)) {
      continue;
    }

    yieldedAny = true;
    yield batch;
    batch = [];
    await yieldToEventLoop();
  }

  const stack: TraversalWorkItem[] = [];
  for (let i = snapshot.entries.length - 1; i >= 0; i--) {
    stack.push({ kind: 'entry', entry: snapshot.entries[i], depth: 0 });
  }

  const visitedDirs = new Set<string>();
  let processed = 0;

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) {
      continue;
    }

    if (current.kind === 'reader') {
      const children = await readEntriesAsync(current.reader);
      if (children.length > 0) {
        stack.push(current);
        for (let i = children.length - 1; i >= 0; i--) {
          stack.push({ kind: 'entry', entry: children[i], depth: current.depth });
        }
      }
    } else {
      const { entry, depth } = current;
      if (isFileSystemDirectoryEntry(entry)) {
        const dirKey = entry.fullPath || `${depth}:${entry.name}`;
        if (depth < MAX_DIRECTORY_DEPTH && !visitedDirs.has(dirKey)) {
          visitedDirs.add(dirKey);
          const reader = createDirectoryReaderSafe(entry);
          if (reader) {
            stack.push({ kind: 'reader', reader, depth: depth + 1 });
          }
        }
      } else if (isFileSystemFileEntry(entry)) {
        if (isIgnoredSystemFile(entry.name)) {
          continue;
        }
        if (isSupportedFileName(entry.name, extensions)) {
          const file = await getFileFromFileSystemEntry(entry);
          if (file) {
            batch.push(file);
            if (batch.length >= batchSize) {
              yieldedAny = true;
              yield batch;
              batch = [];
              await yieldToEventLoop();
            }
          }
        } else {
          recordUnsupported(entry.name);
        }
      }
    }

    processed += 1;
    if (processed % TRAVERSAL_YIELD_INTERVAL === 0) {
      await yieldToEventLoop();
    }
  }

  if (batch.length > 0) {
    yieldedAny = true;
    yield batch;
    batch = [];
  }

  if (!yieldedAny && unsupportedCount === 0 && snapshot.fallbackFiles.length > 0) {
    for (const file of snapshot.fallbackFiles) {
      if (isIgnoredSystemFile(file.name)) {
        continue;
      }
      if (!isSupportedFileName(file.name, extensions)) {
        recordUnsupported(file.name);
        continue;
      }
      batch.push(file);
      if (!(batch.length >= batchSize)) {
        continue;
      }

      yield batch;
      batch = [];
      await yieldToEventLoop();
    }
    if (batch.length > 0) {
      yield batch;
    }
  }

  if (unsupportedCount > 0) {
    onUnsupported?.(unsupportedCount, sampleUnsupported);
  }
}

export const countSupportedFilesInSnapshot = async (
  snapshot: DragTransferSnapshot,
  extensions?: string[],
  onDelta?: (delta: number) => void,
): Promise<number> => {
  let total = 0;
  let pendingDelta = 0;

  const flush = () => {
    if (pendingDelta > 0) {
      const delta = pendingDelta;
      pendingDelta = 0;
      onDelta?.(delta);
    }
  };

  const countFile = (name: string) => {
    if (isIgnoredSystemFile(name) || !isSupportedFileName(name, extensions)) {
      return;
    }
    total += 1;
    pendingDelta += 1;
  };

  for (const file of snapshot.directFiles) {
    countFile(file.name);
  }
  flush();

  const stack: TraversalWorkItem[] = [];
  for (let i = snapshot.entries.length - 1; i >= 0; i--) {
    stack.push({ kind: 'entry', entry: snapshot.entries[i], depth: 0 });
  }

  const visitedDirs = new Set<string>();
  let processed = 0;
  let sawEntryOrDirect = snapshot.directFiles.length > 0;

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) {
      continue;
    }

    if (current.kind === 'reader') {
      const children = await readEntriesAsync(current.reader);
      if (children.length > 0) {
        stack.push(current);
        for (let i = children.length - 1; i >= 0; i--) {
          stack.push({ kind: 'entry', entry: children[i], depth: current.depth });
        }
      }
    } else {
      const { entry, depth } = current;
      if (isFileSystemDirectoryEntry(entry)) {
        const dirKey = entry.fullPath || `${depth}:${entry.name}`;
        if (depth < MAX_DIRECTORY_DEPTH && !visitedDirs.has(dirKey)) {
          visitedDirs.add(dirKey);
          const reader = createDirectoryReaderSafe(entry);
          if (reader) {
            stack.push({ kind: 'reader', reader, depth: depth + 1 });
          }
        }
      } else if (isFileSystemFileEntry(entry)) {
        sawEntryOrDirect = true;
        countFile(entry.name);
      }
    }

    processed += 1;
    if (processed % TRAVERSAL_YIELD_INTERVAL !== 0) {
      continue;
    }

    flush();
    await yieldToEventLoop();
  }

  if (!sawEntryOrDirect && total === 0 && snapshot.fallbackFiles.length > 0) {
    for (const file of snapshot.fallbackFiles) {
      countFile(file.name);
    }
  }

  flush();
  return total;
};

export const collectFilesFromEntries = async (transferEntries: FileSystemEntry[]): Promise<File[]> => {
  const allFiles: File[] = [];
  for await (const batch of streamFileBatchesFromSnapshot(
    { entries: transferEntries, directFiles: [], fallbackFiles: [] },
    { batchSize: 100 },
  )) {
    allFiles.push(...batch);
  }
  return allFiles;
};

export const captureDataTransferSnapshot = (dataTransfer?: DataTransfer | null): DragTransferSnapshot => {
  if (!dataTransfer) {
    return { entries: [], directFiles: [], fallbackFiles: [] };
  }

  const fallbackFiles = Array.from(dataTransfer.files ?? []);
  const supportsEntries =
    typeof DataTransferItem !== 'undefined' && typeof DataTransferItem.prototype.webkitGetAsEntry === 'function';

  if (!supportsEntries || !dataTransfer.items) {
    return { entries: [], directFiles: fallbackFiles, fallbackFiles };
  }

  const entries: FileSystemEntry[] = [];
  const directFiles: File[] = [];

  for (const item of Array.from(dataTransfer.items)) {
    if (item.kind !== 'file') {
      continue;
    }

    const entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
    if (entry) {
      entries.push(entry);
      continue;
    }

    const file = item.getAsFile();
    if (file) {
      directFiles.push(file);
    }
  }

  return { entries, directFiles, fallbackFiles };
};

export const resolveSnapshotFiles = async (snapshot: DragTransferSnapshot): Promise<File[]> => {
  const collected: File[] = [];
  for await (const batch of streamFileBatchesFromSnapshot(snapshot, { batchSize: 100 })) {
    collected.push(...batch);
  }
  return collected;
};

export const hasDraggedFiles = (dataTransfer?: DataTransfer | null): boolean => {
  if (!dataTransfer?.types) {
    return false;
  }
  return Array.from(dataTransfer.types).includes('Files');
};
