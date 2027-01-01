import { decodeImage, imageDimensions, type Decode, type Pixels, type Step, type Transform } from '@immich/native-core';
import { Injectable } from '@nestjs/common';
import { ExifDateTime, WriteTags, exiftool } from 'exiftool-vendored';
import ffmpeg, { FfprobeData, FfprobeStream } from 'fluent-ffmpeg';
import { camelCase, upperFirst } from 'lodash-es';
import { Duration } from 'luxon';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import { dirname, join } from 'node:path';
import { Writable } from 'node:stream';
import { Exif } from 'src/database.js';
import {
  AacProfile,
  Av1Profile,
  ColorMatrix,
  ColorPrimaries,
  ColorTransfer,
  DvProfile,
  DvSignalCompatibility,
  H264Profile,
  HevcProfile,
  LogLevel,
} from 'src/enum.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import type {
  Bitmap,
  GenerateThumbhashOptions,
  GenerateThumbnailOptions,
  ImageDimensions,
  ProbeOptions,
  TranscodeCommand,
  TransformOptions,
  VideoInfo,
  VideoPacketInfo,
} from 'src/types.js';
import { handlePromiseError } from 'src/utils/misc.js';

const probe = (input: string, options: string[]): Promise<FfprobeData> =>
  new Promise((resolve, reject) =>
    ffmpeg.ffprobe(input, options, (error, data) => (error ? reject(error) : resolve(data))),
  );

const pascalCase = (str: string) => upperFirst(camelCase(str.toLowerCase()));

const ROTATIONS: Record<number, Step | undefined> = { 90: 'rotate90', 180: 'rotate180', 270: 'rotate270' };

type ProgressEvent = {
  frames: number;
  currentFps: number;
  currentKbps: number;
  targetSize: number;
  timemark: string;
  percent?: number;
};

export type VideoSampleFramesOptions = {
  adaptiveDurationBudget?: boolean;
  dedupThreshold?: number;
  maxWidth?: number;
  jpegQuality?: number;
  fullDecodeMaxDurationSeconds?: number;
};

export const shouldUseFullVideoDecode = (
  durationSeconds: number,
  isGif: boolean,
  fullDecodeMaxDurationSeconds = 0,
): boolean =>
  isGif || (fullDecodeMaxDurationSeconds > 0 && durationSeconds > 0 && durationSeconds < fullDecodeMaxDurationSeconds);

const FINGERPRINT_GRID_SIZE = 16;

export const computeVideoSampleFrameTarget = (
  durationSeconds: number,
  maxFrames: number,
  adaptiveDurationBudget = false,
): number => {
  if (maxFrames <= 0) {
    return 0;
  }
  if (durationSeconds <= 0) {
    return maxFrames;
  }
  if (!adaptiveDurationBudget) {
    return Math.max(1, Math.min(maxFrames, Math.ceil(durationSeconds * 2)));
  }
  if (durationSeconds <= 2) {
    return Math.min(maxFrames, 1);
  }
  if (durationSeconds <= 5) {
    return Math.min(maxFrames, 2);
  }
  if (durationSeconds <= 30) {
    return Math.min(maxFrames, 4);
  }
  if (durationSeconds <= 180) {
    return Math.min(maxFrames, 6);
  }
  return maxFrames;
};

export const computeLumaFingerprint = (pixels: Pixels, gridSize = FINGERPRINT_GRID_SIZE): Uint8Array => {
  const result = new Uint8Array(gridSize * gridSize);
  const { data, width, height } = pixels;
  if (width <= 0 || height <= 0 || data.length < width * height * 4) {
    return result;
  }

  for (let gy = 0; gy < gridSize; gy++) {
    const sy = Math.min(height - 1, Math.floor(((gy + 0.5) * height) / gridSize));
    for (let gx = 0; gx < gridSize; gx++) {
      const sx = Math.min(width - 1, Math.floor(((gx + 0.5) * width) / gridSize));
      const offset = (sy * width + sx) * 4;
      const r = data[offset];
      const g = data[offset + 1];
      const b = data[offset + 2];
      result[gy * gridSize + gx] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    }
  }

  return result;
};

export const computeFingerprintDifference = (a: Uint8Array, b: Uint8Array): number => {
  const len = Math.min(a.length, b.length);
  if (len === 0) {
    return 1;
  }
  let diffSum = 0;
  for (let i = 0; i < len; i++) {
    diffSum += Math.abs(a[i] - b[i]);
  }
  return diffSum / (len * 255);
};

export const filterDistinctVideoFrames = async (
  framePaths: string[],
  threshold: number,
  getFingerprint: (framePath: string) => Promise<Uint8Array | null>,
): Promise<string[]> => {
  if (threshold <= 0 || framePaths.length <= 1) {
    return framePaths;
  }

  const keptPaths: string[] = [];
  const keptFingerprints: Uint8Array[] = [];

  for (const framePath of framePaths) {
    const fingerprint = await getFingerprint(framePath);
    if (!fingerprint) {
      keptPaths.push(framePath);
      continue;
    }

    if (keptFingerprints.length === 0) {
      keptPaths.push(framePath);
      keptFingerprints.push(fingerprint);
      continue;
    }

    let minDiff = 1;
    for (const prev of keptFingerprints) {
      const diff = computeFingerprintDifference(fingerprint, prev);
      if (diff < minDiff) {
        minDiff = diff;
      }
      if (minDiff < threshold) {
        break;
      }
    }

    if (minDiff < threshold) {
      continue;
    }

    keptPaths.push(framePath);
    keptFingerprints.push(fingerprint);
  }

  return keptPaths.length > 0 ? keptPaths : [framePaths[0]];
};

export type EmbeddedImage = {
  tag: string;
  buffer: Buffer;
  photometricInterpretation?: number;
};

@Injectable()
export class MediaRepository {
  constructor(private logger: LoggingRepository) {
    this.logger.setContext(MediaRepository.name);
  }

  /**
  @param input file path to the input image
  @param tags binary tags to read, e.g. `PreviewImage`
  @returns every copy of each tag across the file's IFDs and maker notes, ordered by `tags`, then by file order
  @throws if the file cannot be read
  */
  async getEmbeddedImages(input: string, tags: string[]): Promise<EmbeddedImage[]> {
    // tags are named explicitly because -all skips some, e.g. JpgFromRaw in RW2
    const result = await exiftool.read(input, {
      readArgs: ['-g1', '-a', '-n', '-b', '-PhotometricInterpretation', ...tags.map((tag) => `-${tag}`)],
    });
    const groups = Object.values(result).filter(
      (value): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value),
    );

    return tags.flatMap((tag) =>
      groups.flatMap((group) => {
        const data = group[tag];
        if (typeof data !== 'string') {
          return [];
        }

        const buffer = Buffer.from(data.replace(/^base64:/, ''), 'base64');
        return { tag, buffer, photometricInterpretation: group.PhotometricInterpretation as number | undefined };
      }),
    );
  }

  async writeExif(tags: Partial<Exif>, output: string): Promise<boolean> {
    try {
      const tagsToWrite: WriteTags = {
        ExifImageWidth: tags.exifImageWidth,
        ExifImageHeight: tags.exifImageHeight,
        DateTimeOriginal: tags.dateTimeOriginal && ExifDateTime.fromMillis(tags.dateTimeOriginal.getTime()),
        ModifyDate: tags.modifyDate && ExifDateTime.fromMillis(tags.modifyDate.getTime()),
        TimeZone: tags.timeZone,
        GPSLatitude: tags.latitude,
        GPSLongitude: tags.longitude,
        ProjectionType: tags.projectionType,
        City: tags.city,
        Country: tags.country,
        Make: tags.make,
        Model: tags.model,
        LensModel: tags.lensModel,
        Fnumber: tags.fNumber?.toFixed(1),
        FocalLength: tags.focalLength?.toFixed(1),
        ISO: tags.iso,
        ExposureTime: tags.exposureTime,
        Rating: tags.rating === null ? 0 : tags.rating,
        // specially convert Orientation to numeric Orientation# for exiftool
        'Orientation#': tags.orientation ? Number(tags.orientation) : undefined,
      };

      await exiftool.write(output, tagsToWrite, {
        ignoreMinorErrors: true,
        writeArgs: ['-overwrite_original'],
      });
      return true;
    } catch (error: any) {
      this.logger.warn(`Could not write exif data to image: ${error.message}`);
      return false;
    }
  }

  async copyTagGroup(tagGroup: string, source: string, target: string): Promise<boolean> {
    try {
      await exiftool.write(
        target,
        {},
        {
          ignoreMinorErrors: true,
          writeArgs: ['-TagsFromFile', source, `-${tagGroup}:all>${tagGroup}:all`, '-overwrite_original'],
        },
      );
      return true;
    } catch (error: any) {
      this.logger.warn(`Could not copy tag data to image: ${error.message}`);
      return false;
    }
  }

  async decodeImage(input: string | Buffer, options: Decode): Promise<Bitmap> {
    try {
      const bitmap = await decodeImage(input, options);
      // the pixels are outside the JS heap, so they are freed by scope rather than left to the garbage collector
      return Object.assign(bitmap, { [Symbol.dispose]: () => bitmap.close() });
    } catch (error) {
      // fall back to an ffmpeg-decoded first frame for formats the native decoder rejects (some RAW/HEIF files)
      if (typeof input !== 'string') {
        throw error;
      }
      const fallback = await this.decodeWithFfmpeg(input);
      if (!fallback) {
        throw error;
      }
      const bitmap = await decodeImage(fallback, options);
      return Object.assign(bitmap, { [Symbol.dispose]: () => bitmap.close() });
    }
  }

  private decodeWithFfmpeg(input: string): Promise<Buffer | null> {
    return new Promise((resolve) => {
      const proc = spawn('ffmpeg', [
        '-nostdin',
        '-v',
        'error',
        '-i',
        input,
        '-frames:v',
        '1',
        '-f',
        'image2pipe',
        '-vcodec',
        'mjpeg',
        '-',
      ]);
      const chunks: Buffer[] = [];
      let stderr = '';
      let bytes = 0;
      proc.stdout.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > 32 * 1024 * 1024) {
          proc.kill();
          return;
        }
        chunks.push(chunk);
      });
      proc.stderr.setEncoding('utf8');
      proc.stderr.on('data', (chunk: string) => {
        stderr += chunk;
      });
      proc.on('error', (error) => {
        this.logger.debug(`FFmpeg fallback decode spawn error for ${input}: ${error.message}`);
        resolve(null);
      });
      proc.on('close', (code) => {
        if (code === 0 && chunks.length > 0) {
          resolve(Buffer.concat(chunks));
        } else {
          if (stderr.trim()) {
            this.logger.debug(`FFmpeg fallback decode failed for ${input} (exit ${code}): ${stderr.trim()}`);
          }
          resolve(null);
        }
      });
    });
  }

  private transform({ size, fit = 'outside', edits = [] }: TransformOptions): Transform {
    const crop = edits.find((edit) => edit.action === 'crop')?.parameters;
    const steps: Step[] = [];
    for (const edit of edits) {
      if (edit.action === 'rotate') {
        const step = ROTATIONS[edit.parameters.angle];
        if (step) {
          steps.push(step);
        }
      } else if (edit.action === 'mirror') {
        steps.push(edit.parameters.axis === 'horizontal' ? 'mirrorHorizontal' : 'mirrorVertical');
      }
    }

    return { crop: crop && { left: crop.x, top: crop.y, width: crop.width, height: crop.height }, steps, size, fit };
  }

  generateThumbnail(image: Bitmap, options: GenerateThumbnailOptions, output: string): Promise<void> {
    const { size, fit, edits, ...encode } = options;
    return image.save(output, encode, this.transform({ size, fit, edits }));
  }

  async straightenFaceCrop(
    input: string | Buffer,
    crop: { centerX: number; centerY: number; halfSize: number; imageWidth: number; imageHeight: number },
    rollDeg: number,
  ): Promise<Buffer | null> {
    if (!Number.isFinite(rollDeg) || Math.abs(rollDeg) < 0.5) {
      return null;
    }

    const rad = (-rollDeg * Math.PI) / 180;
    const expandFactor = Math.abs(Math.cos(rad)) + Math.abs(Math.sin(rad));
    const maxSymHalf = Math.floor(
      Math.min(crop.centerX, crop.centerY, crop.imageWidth - crop.centerX, crop.imageHeight - crop.centerY),
    );
    const effectiveHalf = Math.min(crop.halfSize, Math.floor(maxSymHalf / expandFactor));
    if (effectiveHalf < 16) {
      return null;
    }

    const outerHalf = Math.min(maxSymHalf, Math.ceil(effectiveHalf * expandFactor) + 2);
    const outerSize = outerHalf * 2;
    const innerSize = effectiveHalf * 2;
    const cropX = Math.max(0, Math.round(crop.centerX - outerHalf));
    const cropY = Math.max(0, Math.round(crop.centerY - outerHalf));
    if (cropX + outerSize > crop.imageWidth || cropY + outerSize > crop.imageHeight) {
      return null;
    }

    const filter = [
      `crop=${outerSize}:${outerSize}:${cropX}:${cropY}`,
      `rotate=${rad.toFixed(6)}:ow=iw:oh=ih:c=black`,
      `crop=${innerSize}:${innerSize}:(iw-${innerSize})/2:(ih-${innerSize})/2`,
    ].join(',');

    return new Promise<Buffer | null>((resolve) => {
      const isBuffer = Buffer.isBuffer(input);
      const args = [
        '-nostdin',
        '-y',
        '-v',
        'error',
        '-i',
        isBuffer ? 'pipe:0' : input,
        '-vf',
        filter,
        '-frames:v',
        '1',
        '-strict',
        'unofficial',
        '-f',
        'image2pipe',
        '-vcodec',
        'mjpeg',
        '-q:v',
        '2',
        'pipe:1',
      ];
      const child = spawn(process.env.IMMICH_FFMPEG_PATH || 'ffmpeg', args, {
        stdio: [isBuffer ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      });
      const chunks: Buffer[] = [];
      let stderr = '';
      child.stdout?.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      child.on('error', (error) => {
        this.logger.warn(`Failed to run ffmpeg face straighten: ${error.message}`);
        resolve(null);
      });
      child.on('close', (code) => {
        if (code !== 0 || chunks.length === 0) {
          if (stderr) {
            this.logger.debug(`Face straighten skipped (code=${code}): ${stderr.trim()}`);
          }
          resolve(null);
          return;
        }
        resolve(Buffer.concat(chunks));
      });
      if (!isBuffer || !child.stdin) {
        return;
      }
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    });
  }

  async generateThumbhash(image: Bitmap, options: GenerateThumbhashOptions): Promise<Buffer> {
    const { rgbaToThumbHash } = await import('thumbhash');
    const { data, width, height } = await image.pixels(this.transform({ ...options, fit: 'inside', size: 100 }));
    return Buffer.from(rgbaToThumbHash(width, height, data));
  }

  async probe(input: string, options?: ProbeOptions): Promise<VideoInfo> {
    const results = await probe(input, options?.countFrames ? ['-count_packets'] : []); // gets frame count quickly: https://stackoverflow.com/a/28376817
    return {
      format: {
        formatName: results.format.format_name,
        formatLongName: results.format.format_long_name,
        duration: this.parseFloat(results.format.duration),
        bitrate: this.parseInt(results.format.bit_rate),
        isFragmented: this.isFragmented(results),
      },
      videoStreams: results.streams
        .filter((stream) => stream.codec_type === 'video' && !stream.disposition?.attached_pic)
        .sort((a, b) => this.compareStreams(a, b))
        .map((stream) => {
          const height = this.parseInt(stream.height);
          const dar = this.getDar(stream.display_aspect_ratio);
          const timeBase = this.parseRational(stream.time_base);
          return {
            index: stream.index,
            height,
            width: dar ? Math.round(height * dar) : this.parseInt(stream.width),
            codecName: stream.codec_name === 'h265' ? 'hevc' : (stream.codec_name ?? null),
            profile: this.parseVideoProfile(stream.codec_name, stream.profile as string | undefined) ?? null,
            level: this.parseOptionalInt(stream.level),
            frameCount: this.parseInt(options?.countFrames ? stream.nb_read_packets : stream.nb_frames),
            frameRate: this.parseFrameRate(stream.avg_frame_rate ?? stream.r_frame_rate),
            timeBase: timeBase?.den ?? null,
            timeBaseNum: timeBase?.num ?? null,
            rotation: this.parseInt(stream.rotation),
            bitrate: this.parseInt(stream.bit_rate),
            pixelFormat: stream.pix_fmt || 'yuv420p',
            colorPrimaries: this.parseEnum(ColorPrimaries, stream.color_primaries) ?? ColorPrimaries.Unknown,
            colorMatrix: this.parseEnum(ColorMatrix, stream.color_space) ?? ColorMatrix.Unknown,
            colorTransfer: this.parseEnum(ColorTransfer, stream.color_transfer) ?? ColorTransfer.Unknown,
            dvProfile: this.parseOptionalInt(stream.dv_profile) as DvProfile | null,
            dvLevel: this.parseOptionalInt(stream.dv_level),
            dvBlSignalCompatibilityId: this.parseOptionalInt(
              stream.dv_bl_signal_compatibility_id,
            ) as DvSignalCompatibility | null,
          };
        }),
      audioStreams: results.streams
        .filter((stream) => stream.codec_type === 'audio' && stream.codec_name !== 'unknown')
        .sort((a, b) => this.compareStreams(a, b))
        .map((stream) => ({
          index: stream.index,
          codecName: stream.codec_name ?? null,
          profile:
            stream.codec_name === 'aac' ? this.parseEnum(AacProfile, stream.profile as string | undefined) : null,
          bitrate: this.parseInt(stream.bit_rate),
        })),
    };
  }

  /**
  Needed for accurate segments, especially when remuxing, seeking and/or VFR is involved.
  Scanning packets for keyframes in JS is much faster than -skip_frame nokey since it avoids decoding the video.
  */
  probePackets(input: string, streamIndex: number): Promise<VideoPacketInfo | null> {
    const ffprobe = spawn(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        String(streamIndex),
        '-show_entries',
        'packet=pts,duration,flags',
        '-of',
        'csv=p=0',
        input,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );

    let totalDuration = 0;
    const keyframePts: number[] = [];
    const keyframeAccDuration: number[] = [];
    const keyframeOwnDuration: number[] = [];
    const postDiscard: { pts: number; duration: number }[] = [];
    const parseLine = (line: string) => {
      if (!line) {
        return;
      }
      const [ptsStr, durationStr, flags] = line.split(',', 3);
      const pts = Number.parseInt(ptsStr);
      const duration = Number.parseInt(durationStr);
      if (Number.isNaN(pts) || Number.isNaN(duration) || !flags) {
        return;
      }
      // Discarded packets don't contribute to packet count, but still contribute to video duration
      totalDuration += duration;
      if (flags[1] !== 'D') {
        postDiscard.push({ pts, duration });
      }

      if (flags[0] !== 'K') {
        return;
      }

      keyframePts.push(pts);
      keyframeAccDuration.push(totalDuration);
      // VFR content can have variable duration keyframes,
      // so we need to track their duration separately for accurate segment boundaries.
      // Non-keyframes are accounted for in totalDuration.
      keyframeOwnDuration.push(duration);
    };

    let stderr = '';
    let remainder = '';
    ffprobe.stderr.setEncoding('utf8');
    ffprobe.stderr.on('data', (chunk: string) => (stderr += chunk));
    ffprobe.stdout.setEncoding('utf8');
    ffprobe.stdout.on('data', (chunk: string) => {
      const lines = chunk.split('\n');
      lines[0] = remainder + lines[0];
      remainder = lines.pop() as string;
      for (const line of lines) {
        parseLine(line);
      }
    });

    return new Promise<VideoPacketInfo | null>((resolve, reject) => {
      ffprobe.on('error', reject);
      ffprobe.on('close', (code) => {
        if (code !== 0) {
          return reject(new Error(`ffprobe exited with code ${code}: ${stderr.trim()}`));
        }
        parseLine(remainder);
        if (postDiscard.length === 0) {
          return resolve(null);
        }

        resolve({
          totalDuration,
          packetCount: postDiscard.length,
          outputFrames: this.cfrOutputFrames(postDiscard, postDiscard.length / totalDuration),
          keyframePts,
          keyframeAccDuration,
          keyframeOwnDuration,
        });
      });
    });
  }

  transcode(input: string, output: string | Writable, options: TranscodeCommand): Promise<void> {
    if (!options.twoPass) {
      return new Promise((resolve, reject) => {
        this.configureFfmpegCall(input, output, options)
          .on('error', reject)
          .on('end', () => resolve())
          .run();
      });
    }

    if (typeof output !== 'string') {
      throw new TypeError('Two-pass transcoding does not support writing to a stream');
    }

    // two-pass allows for precise control of bitrate at the cost of running twice
    // recommended for vp9 for better quality and compression
    return new Promise((resolve, reject) => {
      // first pass output is not saved as only the .log file is needed
      this.configureFfmpegCall(input, '/dev/null', options)
        .addOptions('-pass', '1')
        .addOptions('-passlogfile', output)
        .addOptions('-f null')
        .on('error', reject)
        .on('end', () => {
          // second pass
          this.configureFfmpegCall(input, output, options)
            .addOptions('-pass', '2')
            .addOptions('-passlogfile', output)
            .on('error', reject)
            .on('end', () => handlePromiseError(fs.unlink(`${output}-0.log`), this.logger))
            .on('end', () => handlePromiseError(fs.rm(`${output}-0.log.mbtree`, { force: true }), this.logger))
            .on('end', () => resolve())
            .run();
        })
        .run();
    });
  }

  private async extractVideoFrame(input: string, options: TranscodeCommand): Promise<Buffer> {
    const chunks: Buffer[] = [];
    const output = new Writable({
      autoDestroy: false,
      write(chunk: Buffer, _encoding, callback) {
        chunks.push(chunk);
        callback();
      },
    });
    try {
      await this.transcode(input, output, options);
      return Buffer.concat(chunks);
    } finally {
      output.destroy();
    }
  }

  async getVideoFrame(input: string, options: TranscodeCommand): Promise<Buffer> {
    const frame = await this.extractVideoFrame(input, options);
    if (frame.length > 0) {
      return frame;
    }

    const skipFrameIndex = options.inputOptions.indexOf('-skip_frame');
    if (skipFrameIndex === -1) {
      return frame;
    }

    const fallbackInputOptions = [
      ...options.inputOptions.slice(0, skipFrameIndex),
      ...options.inputOptions.slice(skipFrameIndex + 2),
    ];
    this.logger.debug(
      `Video frame extraction with -skip_frame returned empty buffer for ${input}, retrying without -skip_frame`,
    );
    return this.extractVideoFrame(input, { ...options, inputOptions: fallbackInputOptions });
  }

  getImageMetadata(input: string | Buffer): Promise<ImageDimensions> {
    return imageDimensions(input);
  }

  private async computeFrameLumaFingerprint(framePath: string): Promise<Uint8Array | null> {
    try {
      using bitmap = await this.decodeImage(framePath, {
        profile: 'srgb',
        strict: false,
        size: FINGERPRINT_GRID_SIZE,
      });
      const pixels = await bitmap.pixels({ steps: [], size: FINGERPRINT_GRID_SIZE, fit: 'inside' });
      return computeLumaFingerprint(pixels, FINGERPRINT_GRID_SIZE);
    } catch (error: any) {
      this.logger.debug(`Could not fingerprint video sample frame (${framePath}): ${error?.message ?? error}`);
      return null;
    }
  }

  async extractVideoSampleFrames(
    input: string,
    maxFrames = 30,
    durationSeconds?: number,
    options?: VideoSampleFramesOptions,
  ): Promise<string[]> {
    if (!input || maxFrames <= 0) {
      return [];
    }

    let duration = durationSeconds && Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : 0;
    if (!duration) {
      try {
        const info = await this.probe(input);
        duration = Math.max(0, info.format.duration);
      } catch (error: any) {
        this.logger.debug(`Could not probe video duration for frame sampling (${input}): ${error?.message ?? error}`);
      }
    }

    const targetFrames = computeVideoSampleFrameTarget(
      duration,
      maxFrames,
      options?.adaptiveDurationBudget ?? false,
    );
    const minIntervalSeconds = duration > 0 ? Math.max(0.25, duration / targetFrames) : 0;
    const maxWidth = options?.maxWidth ?? 1080;
    const jpegQuality = options?.jpegQuality ?? 2;
    const scaleFilter = `scale='min(${maxWidth},iw)':-2:out_range=pc,format=yuvj420p`;

    const buildFilter = (skipNonIntra: boolean) => {
      if (duration <= 0) {
        return `thumbnail=15,${scaleFilter}`;
      }
      if (skipNonIntra) {
        return `select='isnan(prev_selected_t)+gte(t-prev_selected_t,${minIntervalSeconds.toFixed(6)})',${scaleFilter}`;
      }
      return `fps=${Math.max(0.0001, targetFrames / duration).toFixed(6)},${scaleFilter}`;
    };

    const tempDir = await fs.mkdtemp(join(os.tmpdir(), 'immich-video-frames-'));
    const clearTempFrames = async () => {
      const existing = await fs.readdir(tempDir);
      await Promise.all(
        existing.filter((name) => name.endsWith('.jpg')).map((name) => fs.unlink(join(tempDir, name)).catch(() => {})),
      );
    };
    const listTempFrames = async () => {
      const entries = await fs.readdir(tempDir);
      return entries
        .filter((name) => name.endsWith('.jpg'))
        .sort()
        .map((name) => join(tempDir, name));
    };

    const runExtract = (skipNonIntra: boolean) =>
      new Promise<void>((resolve, reject) => {
        const args = [
          '-nostdin',
          '-y',
          '-v',
          'error',
          ...(skipNonIntra ? ['-skip_frame', 'nointra'] : []),
          '-i',
          input,
          '-vf',
          buildFilter(skipNonIntra),
          ...(skipNonIntra || duration <= 0 ? ['-fps_mode', 'vfr'] : []),
          '-frames:v',
          String(targetFrames),
          '-strict',
          'unofficial',
          '-q:v',
          String(jpegQuality),
          join(tempDir, 'frame_%03d.jpg'),
        ];
        const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let stderr = '';
        proc.stderr.setEncoding('utf8');
        proc.stderr.on('data', (chunk: string) => (stderr += chunk));
        proc.on('error', reject);
        proc.on('close', (code) => {
          if (code === 0) {
            resolve();
          } else {
            reject(new Error(`ffmpeg frame extraction exited with code ${code}: ${stderr.trim()}`));
          }
        });
      });

    const isGifInput = input.toLowerCase().endsWith('.gif');
    const preferFullDecode = shouldUseFullVideoDecode(
      duration,
      isGifInput,
      options?.fullDecodeMaxDurationSeconds ?? 0,
    );

    try {
      let ranFullDecode = preferFullDecode;
      if (preferFullDecode) {
        await runExtract(false);
      } else {
        try {
          await runExtract(true);
        } catch {
          await clearTempFrames();
          ranFullDecode = true;
          await runExtract(false);
        }
      }

      let framePaths = await listTempFrames();

      if (!ranFullDecode && framePaths.length < Math.min(3, targetFrames)) {
        await clearTempFrames();
        await runExtract(false);
        framePaths = await listTempFrames();
      }

      if (framePaths.length === 0) {
        await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
        return [];
      }

      const dedupThreshold = options?.dedupThreshold ?? 0;
      if (dedupThreshold > 0 && framePaths.length > 1) {
        const keptFrames = await filterDistinctVideoFrames(framePaths, dedupThreshold, (framePath) =>
          this.computeFrameLumaFingerprint(framePath),
        );
        this.logger.debug(
          `Deduplicated video sample frames for ${input}: kept ${keptFrames.length}/${framePaths.length} (threshold=${dedupThreshold})`,
        );
        return keptFrames;
      }

      return framePaths;
    } catch (error: any) {
      this.logger.warn(`Failed to extract sample frames from video ${input}: ${error?.message ?? error}`);
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
      return [];
    }
  }

  async withVideoSampleFrames<T>(
    input: string,
    maxFrames: number,
    durationSeconds: number | undefined,
    fn: (framePaths: string[]) => Promise<T>,
    options?: VideoSampleFramesOptions,
  ): Promise<T> {
    const framePaths = await this.extractVideoSampleFrames(input, maxFrames, durationSeconds, options);
    try {
      return await fn(framePaths);
    } finally {
      if (framePaths.length > 0) {
        await this.cleanupVideoSampleFrames(framePaths);
      }
    }
  }

  async cleanupVideoSampleFrames(framePaths: string[]): Promise<void> {
    if (!framePaths || framePaths.length === 0) {
      return;
    }
    const dirs = new Set(framePaths.map((p) => dirname(p)));
    await Promise.all(
      [...dirs]
        .filter((dir) => dir.includes('immich-video-frames-'))
        .map((dir) => fs.rm(dir, { recursive: true, force: true }).catch(() => {})),
    );
  }

  private configureFfmpegCall(input: string, output: string | Writable, options: TranscodeCommand) {
    const ffmpegCall = ffmpeg(input, { niceness: 10 })
      .inputOptions(options.inputOptions)
      .outputOptions(options.outputOptions)
      .output(output)
      .on('start', (command: string) => this.logger.debug(command))
      .on('error', (error, _, stderr) => this.logger.error(stderr || error));

    const { frameCount, percentInterval } = options.progress;
    const frameInterval = Math.ceil(frameCount / (100 / percentInterval));
    if (this.logger.isLevelEnabled(LogLevel.Debug) && frameCount && frameInterval) {
      let lastProgressFrame: number = 0;
      ffmpegCall.on('progress', (progress: ProgressEvent) => {
        if (progress.frames - lastProgressFrame < frameInterval) {
          return;
        }

        lastProgressFrame = progress.frames;
        const percent = ((progress.frames / frameCount) * 100).toFixed(2);
        const ms = progress.currentFps ? Math.floor((frameCount - progress.frames) / progress.currentFps) * 1000 : 0;
        const duration = ms ? Duration.fromMillis(ms).rescale().toHuman({ unitDisplay: 'narrow' }) : '';
        const outputText = output instanceof Writable ? 'stream' : output.split('/').pop();
        this.logger.debug(
          `Transcoding ${percent}% done${duration ? `, estimated ${duration} remaining` : ''} for output ${outputText}`,
        );
      });
    }

    return ffmpegCall;
  }

  private isFragmented({ format, streams }: FfprobeData): boolean {
    const video = streams.find((stream) => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
    return format.format_long_name === 'QuickTime / MOV' && !!video && this.parseInt(video.nb_frames) === 0;
  }

  private parseInt(value: string | number | undefined): number {
    return Number.parseInt(value as string) || 0;
  }

  private parseFloat(value: string | number | undefined): number {
    // eslint-disable-next-line unicorn/prefer-number-coercion
    return Number.parseFloat(value as string) || 0;
  }

  private parseOptionalInt(value: string | number | undefined): number | null {
    const parsed = Number.parseInt(value as string);
    return Number.isNaN(parsed) ? null : parsed;
  }

  private parseEnum<E extends Record<string, number | string>>(enumObj: E, value?: string) {
    if (!value || typeof value !== 'string') {
      return null;
    }

    const parsed = enumObj[pascalCase(value)];
    return typeof parsed === 'number' ? (parsed as Extract<E[keyof E], number>) : null;
  }

  /** Parse a rational like "60000/1001" or "1/600" into `{ num, den }`. */
  private parseRational(value: string | undefined): { num: number; den: number } | null {
    if (value) {
      const [num, den = 1] = value.split('/').map(Number);
      if (num && den) {
        return { num, den };
      }
    }
    return null;
  }

  private parseFrameRate(value: string | undefined): number | null {
    const r = this.parseRational(value);
    return r ? r.num / r.den : null;
  }

  private getDar(dar: string | undefined): number {
    if (dar) {
      const [darW, darH] = dar.split(':').map(Number);
      if (darW && darH) {
        return darW / darH;
      }
    }

    return 0;
  }

  private parseVideoProfile(codec?: string, profile?: string) {
    switch (codec) {
      case 'h264': {
        return this.parseEnum(H264Profile, profile);
      }
      case 'h265':
      case 'hevc': {
        return this.parseEnum(HevcProfile, profile);
      }
      case 'av1': {
        return this.parseEnum(Av1Profile, profile);
      }
      default: {
        return null;
      }
    }
  }

  private compareStreams(a: FfprobeStream, b: FfprobeStream): number {
    const d = (b.disposition?.default ?? 0) - (a.disposition?.default ?? 0);
    if (d !== 0) {
      return d;
    }
    return this.parseInt(b.bit_rate) - this.parseInt(a.bit_rate);
  }

  /* Ported from https://code.ffmpeg.org/FFmpeg/FFmpeg/src/commit/5c44245878e235ae64fe87fb9877644856d33d1d/fftools/ffmpeg_filter.c
   * SPDX-License-Identifier: LGPL-2.1-or-later
   * Copyright (c) FFmpeg authors and contributors — https://ffmpeg.org/
   * Modifications: TS port operating on probe-derived packet metadata rather than decoded AVFrames. */
  private cfrOutputFrames(packets: { pts: number; duration: number }[], slotsPerTick: number) {
    packets.sort((a, b) => a.pts - b.pts);
    const firstPts = packets[0].pts;
    let outputFrames = 0;
    let nextPts = 0;
    const history = [0, 0, 0];
    for (const pkt of packets) {
      const syncIpts = (pkt.pts - firstPts) * slotsPerTick;
      const duration = pkt.duration * slotsPerTick;
      let delta0 = syncIpts - nextPts;
      const delta = delta0 + duration;

      if (delta0 < 0 && delta > 0) {
        delta0 = 0;
      }

      let nb = 1;
      let nbPrev = 0;
      if (delta < -1.1) {
        nb = 0;
      } else if (delta > 1.1) {
        nb = Math.round(delta);
        if (delta0 > 1.1) {
          nbPrev = Math.round(delta0 - 0.6);
        }
      }
      outputFrames += nb;
      nextPts += nb;
      history[2] = history[1];
      history[1] = history[0];
      history[0] = nbPrev;
    }
    const median = history.sort((a, b) => a - b)[1];
    return outputFrames + median;
  }
}
