const TRAVERSAL_YIELD_INTERVAL = 50;

const isFileSystemDirectoryEntry = (entry?: FileSystemEntry | null): entry is FileSystemDirectoryEntry =>
  !!entry && entry.isDirectory;

const isFileSystemFileEntry = (entry?: FileSystemEntry | null): entry is FileSystemFileEntry =>
  !!entry && entry.isFile;

const getFileFromFileSystemEntry = (fileSystemFileEntry: FileSystemFileEntry): Promise<File | null> =>
  new Promise((resolve) => {
    try {
      fileSystemFileEntry.file(resolve, () => resolve(null));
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

const getContentsFromFileSystemDirectoryEntry = async (
  fileSystemDirectoryEntry: FileSystemDirectoryEntry,
): Promise<FileSystemEntry[]> => {
  try {
    const reader = fileSystemDirectoryEntry.createReader();
    const collected: FileSystemEntry[] = [];
    let entries: FileSystemEntry[];

    do {
      entries = await readEntriesAsync(reader);
      if (entries.length > 0) {
        collected.push(...entries);
      }
    } while (entries.length > 0);

    return collected;
  } catch {
    return [];
  }
};

export const collectFilesFromEntries = async (transferEntries: FileSystemEntry[]): Promise<File[]> => {
  const allFiles: File[] = [];
  const stack: FileSystemEntry[] = [...transferEntries];
  let processed = 0;

  while (stack.length > 0) {
    const currentEntry = stack.pop();
    if (isFileSystemDirectoryEntry(currentEntry)) {
      const children = await getContentsFromFileSystemDirectoryEntry(currentEntry);
      for (let i = children.length - 1; i >= 0; i--) {
        stack.push(children[i]);
      }
    } else if (isFileSystemFileEntry(currentEntry)) {
      const file = await getFileFromFileSystemEntry(currentEntry);
      if (file) {
        allFiles.push(file);
      }
    }

    processed++;
    if (processed % TRAVERSAL_YIELD_INTERVAL === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  return allFiles;
};

export type DragTransferSnapshot = {
  entries: FileSystemEntry[];
  directFiles: File[];
  fallbackFiles: File[];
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
  const directoryFiles = snapshot.entries.length > 0 ? await collectFilesFromEntries(snapshot.entries) : [];
  const combined = [...snapshot.directFiles, ...directoryFiles];
  if (combined.length > 0) {
    return combined;
  }
  return snapshot.fallbackFiles;
};

export const hasDraggedFiles = (dataTransfer?: DataTransfer | null): boolean => {
  if (!dataTransfer?.types) {
    return false;
  }
  return Array.from(dataTransfer.types).includes('Files');
};
