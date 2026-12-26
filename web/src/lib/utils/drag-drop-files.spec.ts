import { describe, expect, it, vi } from 'vitest';
import {
  captureDataTransferSnapshot,
  collectFilesFromEntries,
  countSupportedFilesInSnapshot,
  hasDraggedFiles,
  resolveSnapshotFiles,
  streamFileBatchesFromSnapshot,
} from './drag-drop-files';

const createFileEntry = (file: File, onOpen?: () => void): FileSystemFileEntry =>
  ({
    isFile: true,
    isDirectory: false,
    name: file.name,
    fullPath: `/${file.name}`,
    file: (success: (f: File) => void) => {
      onOpen?.();
      success(file);
    },
  }) as unknown as FileSystemFileEntry;

const createFailingFileEntry = (name: string): FileSystemFileEntry =>
  ({
    isFile: true,
    isDirectory: false,
    name,
    fullPath: `/${name}`,
    file: (_success: (f: File) => void, error?: (err: DOMException) => void) =>
      error?.(new DOMException('Unreadable', 'NotReadableError')),
  }) as unknown as FileSystemFileEntry;

const createDirectoryEntry = (
  name: string,
  children: FileSystemEntry[],
  fullPath = `/${name}`,
  chunkSize = children.length || 1,
): FileSystemDirectoryEntry =>
  ({
    isFile: false,
    isDirectory: true,
    name,
    fullPath,
    createReader: () => {
      let offset = 0;
      return {
        readEntries: (success: (entries: FileSystemEntry[]) => void) => {
          if (offset >= children.length) {
            success([]);
            return;
          }
          const slice = children.slice(offset, offset + chunkSize);
          offset += slice.length;
          success(slice);
        },
      };
    },
  }) as unknown as FileSystemDirectoryEntry;

describe('drag-drop-files', () => {
  it('detects file drag types accurately', () => {
    expect(hasDraggedFiles({ types: ['Files'] } as unknown as DataTransfer)).toBe(true);
    expect(hasDraggedFiles({ types: ['text/plain'] } as unknown as DataTransfer)).toBe(false);
    expect(hasDraggedFiles(null)).toBe(false);
  });

  it('traverses nested directories and skips unreadable entries without failing the batch', async () => {
    const fileA = new File(['a'], 'a.jpg', { type: 'image/jpeg' });
    const fileB = new File(['b'], 'b.mp4', { type: 'video/mp4' });
    const rootDir = createDirectoryEntry('trip', [
      createFileEntry(fileA),
      createFailingFileEntry('broken-symlink'),
      createDirectoryEntry('nested', [createFileEntry(fileB)], '/trip/nested'),
    ]);

    const files = await collectFilesFromEntries([rootDir]);
    expect(files.map((f) => f.name)).toEqual(['a.jpg', 'b.mp4']);
  });

  it('preserves synchronously captured fallback files when entry traversal yields nothing', async () => {
    const fallback = new File(['fallback'], 'photo.png', { type: 'image/png' });
    const dt = {
      files: [fallback],
      items: [
        {
          kind: 'file',
          webkitGetAsEntry: () => null,
          getAsFile: () => null,
        },
      ],
    } as unknown as DataTransfer;

    const snapshot = captureDataTransferSnapshot(dt);
    const resolved = await resolveSnapshotFiles(snapshot);
    expect(resolved).toEqual([fallback]);
  });

  it('streams large directories lazily in bounded batches without opening unsupported or macOS junk files', async () => {
    const openedUnsupported = vi.fn();
    const unsupportedCallback = vi.fn();

    const entries: FileSystemEntry[] = [
      createFileEntry(new File(['junk'], '.DS_Store'), openedUnsupported),
      createFileEntry(new File(['fork'], '._IMG_001.jpg'), openedUnsupported),
      createFileEntry(new File(['meta'], 'sidecar.json'), openedUnsupported),
      ...Array.from({ length: 7 }, (_, i) =>
        createFileEntry(new File([`img-${i}`], `img_${i}.jpg`, { type: 'image/jpeg' })),
      ),
    ];

    const dir = createDirectoryEntry('large-album', entries, '/large-album', 4);
    const batchSizes: number[] = [];
    const seenNames: string[] = [];

    for await (const batch of streamFileBatchesFromSnapshot(
      { entries: [dir], directFiles: [], fallbackFiles: [] },
      { extensions: ['.jpg'], batchSize: 3, onUnsupported: unsupportedCallback },
    )) {
      batchSizes.push(batch.length);
      seenNames.push(...batch.map((f) => f.name));
    }

    expect(batchSizes).toEqual([3, 3, 1]);
    expect(seenNames).toEqual([
      'img_0.jpg',
      'img_1.jpg',
      'img_2.jpg',
      'img_3.jpg',
      'img_4.jpg',
      'img_5.jpg',
      'img_6.jpg',
    ]);
    expect(openedUnsupported).not.toHaveBeenCalled();
    expect(unsupportedCallback).toHaveBeenCalledWith(1, 'sidecar.json');
  });

  it('stops directory traversal on cyclic fullPath references', async () => {
    const children: FileSystemEntry[] = [createFileEntry(new File(['a'], 'ok.jpg'))];
    const cyclic = createDirectoryEntry('loop', children, '/loop');
    children.push(cyclic);

    const files = await collectFilesFromEntries([cyclic]);
    expect(files.map((f) => f.name)).toEqual(['ok.jpg']);
  });

  it('counts supported files across nested directories without opening any File handles', async () => {
    const openedAny = vi.fn();
    const deltas: number[] = [];

    const dir = createDirectoryEntry(
      'mega',
      [
        createFileEntry(new File(['x'], '.DS_Store'), openedAny),
        createFileEntry(new File(['x'], 'notes.txt'), openedAny),
        createFileEntry(new File(['x'], 'a.jpg'), openedAny),
        createDirectoryEntry(
          'sub',
          [createFileEntry(new File(['x'], 'b.jpg'), openedAny), createFileEntry(new File(['x'], 'c.jpg'), openedAny)],
          '/mega/sub',
        ),
      ],
      '/mega',
      2,
    );

    const total = await countSupportedFilesInSnapshot(
      { entries: [dir], directFiles: [], fallbackFiles: [] },
      ['.jpg'],
      (delta) => {
        deltas.push(delta);
      },
    );

    expect(total).toBe(3);
    expect(deltas.reduce((sum, n) => sum + n, 0)).toBe(3);
    expect(openedAny).not.toHaveBeenCalled();
  });
});
