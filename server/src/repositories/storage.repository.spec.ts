import fs from 'node:fs/promises';
import { vitest } from 'vitest';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { StorageRepository } from 'src/repositories/storage.repository.js';
import { automock } from 'test/utils.js';

const mocks = vitest.hoisted(() => {
  const watcher = {
    close: vitest.fn(),
    on: vitest.fn(),
  };
  watcher.on.mockReturnValue(watcher);

  return { watch: vitest.fn(() => watcher), watcher };
});

vitest.mock('chokidar', () => ({ watch: mocks.watch }));

const getHandler = (event: string) => {
  const handler = mocks.watcher.on.mock.calls.find(([name]) => name === event)?.[1];
  if (!handler) {
    throw new Error(`Missing ${event} handler`);
  }
  return handler;
};

describe(StorageRepository.name, () => {
  let sut: StorageRepository;

  beforeEach(() => {
    // eslint-disable-next-line no-sparse-arrays
    sut = new StorageRepository(automock(LoggingRepository, { args: [, { getEnv: () => ({}) }], strict: false }));
    mocks.watch.mockReset().mockReturnValue(mocks.watcher);
    mocks.watcher.on.mockReset().mockReturnValue(mocks.watcher);
    mocks.watcher.close.mockReset().mockResolvedValue(undefined);
  });

  describe('watch', () => {
    it('should register event handlers and close the watcher', async () => {
      const onReady = vitest.fn();
      const onAdd = vitest.fn();
      const onChange = vitest.fn();
      const onUnlink = vitest.fn();
      const onError = vitest.fn();
      const close = sut.watch(['/photos'], {}, { onAdd, onChange, onError, onReady, onUnlink });

      expect(mocks.watch).toHaveBeenCalledWith(
        ['/photos'],
        expect.objectContaining({ followSymlinks: false, ignored: expect.any(Function) }),
      );

      const error = new Error('watch error');
      getHandler('ready')();
      getHandler('add')('/photos/add.jpg');
      getHandler('change')('/photos/change.jpg');
      getHandler('unlink')('/photos/unlink.jpg');
      getHandler('error')(error);

      expect(onReady).toHaveBeenCalledWith();
      expect(onAdd).toHaveBeenCalledWith('/photos/add.jpg');
      expect(onChange).toHaveBeenCalledWith('/photos/change.jpg');
      expect(onUnlink).toHaveBeenCalledWith('/photos/unlink.jpg');
      expect(onError).toHaveBeenCalledWith(error);

      await close();
      expect(mocks.watcher.close).toHaveBeenCalledWith();
    });

    it('should convert ignored glob arrays to a case-insensitive matcher', () => {
      sut.watch(['/photos'], { ignored: ['**/excluded/**'] }, {});
      const [, options] = mocks.watch.mock.lastCall as unknown as [string[], { ignored?: unknown }];
      const ignored = options.ignored as (path: string) => boolean;

      expect(typeof ignored).toBe('function');
      expect(ignored('/photos/EXCLUDED/photo.jpg')).toBe(true);
      expect(ignored('/photos/included/photo.jpg')).toBe(false);
    });

    it('should tolerate missing event callbacks', () => {
      sut.watch(['/photos'], {}, {});

      expect(() => {
        getHandler('ready')();
        getHandler('add')('/photos/add.jpg');
        getHandler('change')('/photos/change.jpg');
        getHandler('unlink')('/photos/unlink.jpg');
        getHandler('error')(new Error('watch error'));
      }).not.toThrow();
    });
  });

  describe('checkDiskUsageForPaths', () => {
    afterEach(() => {
      vitest.restoreAllMocks();
    });

    it('should sum distinct devices, deduplicate shared mounts, and skip unreadable paths', async () => {
      vitest
        .spyOn(fs, 'stat')
        .mockResolvedValueOnce({ dev: 10 } as Awaited<ReturnType<typeof fs.stat>>)
        .mockResolvedValueOnce({ dev: 10 } as Awaited<ReturnType<typeof fs.stat>>)
        .mockRejectedValueOnce(new Error('ENOENT'))
        .mockResolvedValueOnce({ dev: 20 } as Awaited<ReturnType<typeof fs.stat>>);

      vitest
        .spyOn(fs, 'statfs')
        .mockResolvedValueOnce({ bavail: 200, bfree: 200, blocks: 1000, frsize: 1000 } as Awaited<
          ReturnType<typeof fs.statfs>
        >)
        .mockResolvedValueOnce({ bavail: 250, bfree: 250, blocks: 500, frsize: 1000 } as Awaited<
          ReturnType<typeof fs.statfs>
        >);

      const result = await sut.checkDiskUsageForPaths([
        { label: 'DriveA', path: '/Volumes/DriveA/library' },
        { label: 'DriveA-Dup', path: '/Volumes/DriveA/upload' },
        { label: 'Offline', path: '/Volumes/Offline/library' },
        { label: 'DriveB', path: '/Volumes/DriveB/library' },
      ]);

      expect(result).toEqual({
        available: 450_000,
        free: 450_000,
        total: 1_500_000,
        volumes: [
          {
            label: 'DriveA',
            path: '/Volumes/DriveA/library',
            available: 200_000,
            free: 200_000,
            total: 1_000_000,
          },
          {
            label: 'DriveB',
            path: '/Volumes/DriveB/library',
            available: 250_000,
            free: 250_000,
            total: 500_000,
          },
        ],
      });
    });

    it('should deduplicate aggregate totals for sibling volumes sharing the same physical pool', async () => {
      vitest
        .spyOn(fs, 'stat')
        .mockResolvedValueOnce({ dev: 101 } as Awaited<ReturnType<typeof fs.stat>>)
        .mockResolvedValueOnce({ dev: 102 } as Awaited<ReturnType<typeof fs.stat>>);

      vitest
        .spyOn(fs, 'statfs')
        .mockResolvedValueOnce({ bavail: 200_000_000, bfree: 200_000_000, blocks: 1_000_000_000, frsize: 1024 } as Awaited<
          ReturnType<typeof fs.statfs>
        >)
        .mockResolvedValueOnce({ bavail: 200_000_000, bfree: 200_000_000, blocks: 1_000_000_000, frsize: 1024 } as Awaited<
          ReturnType<typeof fs.statfs>
        >);

      const result = await sut.checkDiskUsageForPaths([
        { label: 'APFS-Vol1', path: '/mnt/pool/vol1' },
        { label: 'APFS-Vol2', path: '/mnt/pool/vol2' },
      ]);

      expect(result.volumes).toHaveLength(2);
      expect(result.total).toBe(1_024_000_000_000);
      expect(result.free).toBe(204_800_000_000);
      expect(result.available).toBe(204_800_000_000);
    });
  });
});
