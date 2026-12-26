import { Mocked, vitest } from 'vitest';
import { MediaRepository } from 'src/repositories/media.repository.js';
import type { RepositoryInterface } from 'src/types.js';

export const newMediaRepositoryMock = (): Mocked<RepositoryInterface<MediaRepository>> => {
  return {
    generateThumbnail: vitest.fn().mockImplementation(() => Promise.resolve()),
    straightenFaceCrop: vitest.fn().mockResolvedValue(null),
    writeExif: vitest.fn().mockImplementation(() => Promise.resolve()),
    copyTagGroup: vitest.fn().mockImplementation(() => Promise.resolve()),
    generateThumbhash: vitest.fn().mockResolvedValue(Buffer.from('')),
    decodeImage: vitest.fn().mockResolvedValue({ [Symbol.dispose]: vitest.fn() }),
    getEmbeddedImages: vitest.fn().mockResolvedValue([]),
    probe: vitest.fn(),
    probePackets: vitest.fn().mockResolvedValue({
      totalDuration: 0,
      packetCount: 0,
      outputFrames: 0,
      keyframePts: [],
      keyframeAccDuration: [],
      keyframeOwnDuration: [],
    }),
    transcode: vitest.fn(),
    getVideoFrame: vitest.fn().mockResolvedValue(Buffer.from('')),
    getImageMetadata: vitest.fn().mockResolvedValue({ width: 0, height: 0 }),
    extractVideoSampleFrames: vitest.fn().mockResolvedValue([]),
    withVideoSampleFrames: vitest
      .fn()
      .mockImplementation((_input, _maxFrames, _duration, fn) => Promise.resolve(fn([]))),
    cleanupVideoSampleFrames: vitest.fn().mockResolvedValue(undefined),
  };
};
