import { describe, expect, it } from 'vitest';
import {
  captureDataTransferSnapshot,
  collectFilesFromEntries,
  hasDraggedFiles,
  resolveSnapshotFiles,
} from './drag-drop-files';

const createFileEntry = (file: File): FileSystemFileEntry =>
  ({
    isFile: true,
    isDirectory: false,
    name: file.name,
    fullPath: `/${file.name}`,
    file: (success: (f: File) => void) => success(file),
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

const createDirectoryEntry = (name: string, children: FileSystemEntry[]): FileSystemDirectoryEntry =>
  ({
    isFile: false,
    isDirectory: true,
    name,
    fullPath: `/${name}`,
    createReader: () => {
      let read = false;
      return {
        readEntries: (success: (entries: FileSystemEntry[]) => void) => {
          if (read) {
            success([]);
            return;
          }
          read = true;
          success(children);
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
      createDirectoryEntry('nested', [createFileEntry(fileB)]),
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
});
