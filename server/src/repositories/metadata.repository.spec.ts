import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MetadataRepository } from 'src/repositories/metadata.repository.js';
import { automock } from 'test/utils.js';

describe(MetadataRepository.name, () => {
  let sut: MetadataRepository;
  let logger: ReturnType<typeof automock<LoggingRepository>>;

  beforeEach(() => {
    logger = automock(LoggingRepository);
    logger.setContext.mockImplementation(() => {});
    logger.warn.mockImplementation(() => {});
    sut = new MetadataRepository(logger);
  });

  afterEach(async () => {
    await sut?.teardown();
  });

  describe('writeTags', () => {
    it('should suffix tag keys with ^ and resolve when exiftool succeeds', async () => {
      const writeSpy = vitest.spyOn((sut as any).exiftool, 'write').mockResolvedValue({});

      await expect(sut.writeTags('/tmp/test.xmp', { Description: 'hello', TagsList: ['a'] })).resolves.toBeUndefined();

      expect(writeSpy).toHaveBeenCalledWith('/tmp/test.xmp', {
        'Description^': 'hello',
        'TagsList^': ['a'],
      });
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('should log a warning and rethrow when exiftool write fails', async () => {
      const err = new Error('File already exists: /tmp/test.xmp');
      vitest.spyOn((sut as any).exiftool, 'write').mockRejectedValue(err);

      await expect(sut.writeTags('/tmp/test.xmp', { TagsList: ['a'] })).rejects.toThrow(err);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('Error writing exif data (/tmp/test.xmp)'));
    });
  });
});
