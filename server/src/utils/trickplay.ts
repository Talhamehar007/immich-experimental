import { execFile, spawn } from 'node:child_process';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { StorageCore } from 'src/cores/storage.core.js';

const execFileAsync = promisify(execFile);

export interface TrickplayManifest {
  version: number;
  interval: number;
  width: number;
  height: number;
  cols: number;
  rows: number;
  count: number;
  sheets: number;
  generatedAt?: number;
}

export interface TrickplayPlan {
  interval: number;
  width: number;
  height: number;
  cols: number;
  rows: number;
  expectedCount: number;
}

export interface TrickplaySettings {
  tileSize?: number;
  quality?: number;
  intervalScale?: number;
  maxTiles?: number;
  hardwareAcceleration?: boolean;
}

export interface KeyframeCoverage {
  keyframeCount: number;
  maxGapSeconds: number;
  tailGapSeconds: number;
}

export interface EnsureTrickplayOptions {
  assetId: string;
  ownerId: string;
  originalPath: string;
  durationSeconds?: number;
  width?: number;
  height?: number;
  force?: boolean;
  settings?: TrickplaySettings;
}

const TRICKPLAY_VERSION = 2;
const MAX_TILE_DIMENSION = 320;
const MAX_GRID_SIDE = 10;
const MAX_TOTAL_TILES = 1200;
const DEFAULT_QUALITY = 85;
const MANIFEST_FILENAME = 'manifest.json';

const inFlight = new Map<string, Promise<TrickplayManifest | null>>();

const toEven = (value: number, min = 32): number => {
  const rounded = Math.max(min, Math.round(value));
  return rounded % 2 === 0 ? rounded : rounded + 1;
};

export const parseDurationMs = (durationMs?: number | null): number =>
  typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0 ? durationMs / 1000 : 0;

export const parseDurationString = (duration?: string | number | null): number => {
  if (typeof duration === 'number') {
    return Number.isFinite(duration) && duration > 0 ? duration : 0;
  }
  if (!duration || typeof duration !== 'string') {
    return 0;
  }
  const parts = duration.split(':').map(Number);
  if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  const asNum = Number(duration);
  return Number.isFinite(asNum) && asNum > 0 ? asNum : 0;
};

export const shouldSkipNonKeyframes = (interval: number, durationSeconds = 0, width = 0, height = 0): boolean =>
  interval >= 2 || durationSeconds > 120 || Math.max(width, height) >= 2160;

export const computeKeyframeCoverage = (keyframeTimestamps: number[], durationSeconds: number): KeyframeCoverage => {
  if (keyframeTimestamps.length === 0) {
    return {
      keyframeCount: 0,
      maxGapSeconds: Math.max(0, durationSeconds),
      tailGapSeconds: Math.max(0, durationSeconds),
    };
  }

  const sorted = [...keyframeTimestamps]
    .filter((t) => Number.isFinite(t))
    .map((t) => Math.max(0, t))
    .sort((a, b) => a - b);

  if (sorted.length === 0) {
    return {
      keyframeCount: 0,
      maxGapSeconds: Math.max(0, durationSeconds),
      tailGapSeconds: Math.max(0, durationSeconds),
    };
  }

  let maxGapSeconds = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i] - sorted[i - 1];
    if (gap > maxGapSeconds) {
      maxGapSeconds = gap;
    }
  }

  const tailGapSeconds = durationSeconds > 0 ? Math.max(0, durationSeconds - (sorted.at(-1) ?? 0)) : 0;
  if (tailGapSeconds > maxGapSeconds) {
    maxGapSeconds = tailGapSeconds;
  }

  return {
    keyframeCount: sorted.length,
    maxGapSeconds,
    tailGapSeconds,
  };
};

export const hasAdequateKeyframeDensity = (
  coverage: KeyframeCoverage | null,
  plan: TrickplayPlan,
  durationSeconds: number,
): boolean => {
  if (!coverage || coverage.keyframeCount <= 0) {
    return false;
  }

  const minRequiredKeyframes = Math.min(plan.expectedCount, Math.max(3, Math.ceil(plan.expectedCount * 0.5)));
  if (coverage.keyframeCount < minRequiredKeyframes) {
    return false;
  }

  const maxAllowedGap = Math.max(plan.interval * 3, 6);
  if (coverage.maxGapSeconds > maxAllowedGap) {
    return false;
  }

  const maxAllowedTailGap = Math.max(plan.interval * 2, 4);
  return !(durationSeconds > 0 && coverage.tailGapSeconds > maxAllowedTailGap);
};

export const qualityToFfmpegQ = (quality = DEFAULT_QUALITY): number => {
  const clamped = Math.max(1, Math.min(100, quality));
  return Math.max(2, Math.min(31, Math.round(22 - (clamped / 100) * 20)));
};

export const computeTrickplayTimeoutMs = (durationSeconds = 0): number => {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return 120_000;
  }
  return Math.min(600_000, Math.max(120_000, Math.ceil(durationSeconds * 150)));
};

export const chooseTrickplayPlan = (
  durationSeconds: number,
  videoWidth?: number | null,
  videoHeight?: number | null,
  settings?: TrickplaySettings,
): TrickplayPlan | null => {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return null;
  }

  let baseInterval: number;
  if (durationSeconds <= 20) {
    baseInterval = 0.5;
  } else if (durationSeconds <= 120) {
    baseInterval = 1;
  } else if (durationSeconds <= 600) {
    baseInterval = 2;
  } else if (durationSeconds <= 1800) {
    baseInterval = 4;
  } else {
    baseInterval = 5;
  }

  const intervalScale =
    settings?.intervalScale && Number.isFinite(settings.intervalScale) && settings.intervalScale > 0
      ? settings.intervalScale
      : 1;
  let interval = Math.max(0.25, Number((baseInterval * intervalScale).toFixed(4)));

  const maxTiles =
    settings?.maxTiles && Number.isFinite(settings.maxTiles) && settings.maxTiles >= 50
      ? Math.round(settings.maxTiles)
      : MAX_TOTAL_TILES;

  if (Math.ceil(durationSeconds / interval) > maxTiles) {
    interval = Math.ceil(durationSeconds / maxTiles);
  }

  const expectedCount = Math.max(1, Math.min(maxTiles, Math.floor(durationSeconds / interval)));
  const cols = Math.min(MAX_GRID_SIDE, expectedCount);
  const rows = Math.min(MAX_GRID_SIDE, Math.max(1, Math.ceil(expectedCount / cols)));

  const maxTileDimension =
    settings?.tileSize && Number.isFinite(settings.tileSize) && settings.tileSize >= 160
      ? toEven(settings.tileSize, 160)
      : MAX_TILE_DIMENSION;

  let width = maxTileDimension;
  let height = toEven((maxTileDimension * 9) / 16, 64);
  if (videoWidth && videoHeight && videoWidth > 0 && videoHeight > 0) {
    const ratio = videoWidth / videoHeight;
    if (ratio >= 1) {
      width = maxTileDimension;
      height = toEven(maxTileDimension / ratio, 64);
    } else {
      height = maxTileDimension;
      width = toEven(maxTileDimension * ratio, 64);
    }
  }

  return { interval, width, height, cols, rows, expectedCount };
};

export const getTrickplayDirectory = (ownerId: string, assetId: string): string =>
  StorageCore.getTrickplayFolder({ ownerId, id: assetId });

export const getTrickplaySheetPath = (dir: string, sheetIndex: number): string => join(dir, `sheet_${sheetIndex}.jpg`);

export const readTrickplayManifest = async (dir: string): Promise<TrickplayManifest | null> => {
  try {
    const manifestPath = join(dir, MANIFEST_FILENAME);
    const [raw, fileStat] = await Promise.all([readFile(manifestPath, 'utf8'), stat(manifestPath)]);
    const parsed = JSON.parse(raw) as TrickplayManifest;
    if (
      parsed &&
      parsed.version === TRICKPLAY_VERSION &&
      parsed.sheets > 0 &&
      parsed.count > 0 &&
      parsed.width > 0 &&
      parsed.height > 0
    ) {
      return {
        ...parsed,
        generatedAt:
          typeof parsed.generatedAt === 'number' && Number.isFinite(parsed.generatedAt)
            ? parsed.generatedAt
            : Math.floor(fileStat.mtimeMs),
      };
    }
    return null;
  } catch {
    return null;
  }
};

const resolveFfmpegBinary = (): string => process.env.IMMICH_REAL_FFMPEG || 'ffmpeg';

const probeKeyframeCoverage = async (
  originalPath: string,
  durationSeconds: number,
): Promise<KeyframeCoverage | null> => {
  const ffprobeBin = process.env.IMMICH_REAL_FFPROBE || 'ffprobe';
  return new Promise((resolve) => {
    const proc = spawn(
      ffprobeBin,
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'packet=pts_time,dts_time,flags',
        '-of',
        'csv=p=0',
        originalPath,
      ],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    );

    const keyframes: number[] = [];
    let buffer = '';
    let settled = false;

    const finish = (result: KeyframeCoverage | null) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      finish(null);
    }, 30_000);

    const parseLine = (line: string) => {
      if (!line || !line.includes('K')) {
        return;
      }
      const parts = line.split(',');
      if (parts.length < 3 || !parts[2].includes('K')) {
        return;
      }
      const pts = Number(parts[0]);
      const dts = Number(parts[1]);
      if (Number.isFinite(pts)) {
        keyframes.push(pts);
      } else if (Number.isFinite(dts)) {
        keyframes.push(dts);
      }
    };

    proc.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      let newlineIdx = buffer.indexOf('\n');
      while (newlineIdx !== -1) {
        parseLine(buffer.slice(0, newlineIdx).trim());
        buffer = buffer.slice(newlineIdx + 1);
        newlineIdx = buffer.indexOf('\n');
      }
    });

    proc.on('error', () => finish(null));
    proc.on('close', (code) => {
      if (buffer.trim()) {
        parseLine(buffer.trim());
      }
      if (code !== 0) {
        finish(null);
        return;
      }
      finish(computeKeyframeCoverage(keyframes, durationSeconds));
    });
  });
};

const probeVideoMetadata = async (
  originalPath: string,
): Promise<{ duration: number; width: number; height: number } | null> => {
  const ffprobeBin = process.env.IMMICH_REAL_FFPROBE || 'ffprobe';
  try {
    const { stdout } = await execFileAsync(
      ffprobeBin,
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height,rotation:stream_side_data=rotation:format=duration',
        '-of',
        'json',
        originalPath,
      ],
      { timeout: 15_000 },
    );
    const data = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{
        width?: number;
        height?: number;
        side_data_list?: Array<{ rotation?: number }>;
      }>;
    };
    const stream = data.streams?.[0];
    const duration = Number(data.format?.duration ?? 0);
    let width = stream?.width ?? 0;
    let height = stream?.height ?? 0;
    const rotation = Math.abs(stream?.side_data_list?.find((s) => s.rotation !== undefined)?.rotation ?? 0);
    if (rotation === 90 || rotation === 270) {
      [width, height] = [height, width];
    }
    return { duration: Number.isFinite(duration) ? duration : 0, width, height };
  } catch {
    return null;
  }
};

const listSheets = async (dir: string): Promise<string[]> => {
  const files = await readdir(dir);
  return files
    .filter((file) => /^sheet_\d+\.jpg$/.test(file))
    .sort((a, b) => Number(a.slice(6, -4)) - Number(b.slice(6, -4)));
};

const formatFpsExpr = (interval: number): string =>
  interval < 1 ? String(Number((1 / interval).toFixed(4))) : `1/${interval}`;

const buildVideoFilter = (plan: TrickplayPlan): string =>
  [
    `fps=${formatFpsExpr(plan.interval)}`,
    `scale=${plan.width}:${plan.height}:force_original_aspect_ratio=decrease:flags=fast_bilinear`,
    `pad=${plan.width}:${plan.height}:(ow-iw)/2:(oh-ih)/2:black`,
    'format=yuvj420p',
    `tile=${plan.cols}x${plan.rows}`,
  ].join(',');

const runFfmpegTrickplay = async (
  originalPath: string,
  dir: string,
  plan: TrickplayPlan,
  skipNonKey: boolean,
  useVideoToolbox: boolean,
  ffmpegQ: number,
  timeoutMs: number,
): Promise<string[]> => {
  const vf = buildVideoFilter(plan);
  const args = ['-hide_banner', '-loglevel', 'error'];
  if (useVideoToolbox) {
    args.push('-hwaccel', 'videotoolbox');
  }
  if (skipNonKey) {
    args.push('-skip_frame', 'nokey');
  }
  args.push(
    '-i',
    originalPath,
    '-an',
    '-sn',
    '-dn',
    '-vf',
    vf,
    '-strict',
    'unofficial',
    '-q:v',
    String(ffmpegQ),
    '-start_number',
    '0',
    '-y',
    join(dir, 'sheet_%d.jpg'),
  );

  await execFileAsync(resolveFfmpegBinary(), args, { timeout: timeoutMs });
  return listSheets(dir);
};

const runFfmpegKeyframeDropPipeline = async (
  originalPath: string,
  dir: string,
  plan: TrickplayPlan,
  useVideoToolbox: boolean,
  ffmpegQ: number,
  timeoutMs: number,
): Promise<string[]> => {
  const ffmpegBin = resolveFfmpegBinary();
  const vf = buildVideoFilter(plan);

  const demuxArgs = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    originalPath,
    '-map',
    '0:v:0',
    '-c:v',
    'copy',
    '-bsf:v',
    'noise=drop=not(key)',
    '-f',
    'matroska',
    'pipe:1',
  ];

  const decodeArgs = ['-hide_banner', '-loglevel', 'error'];
  if (useVideoToolbox) {
    decodeArgs.push('-hwaccel', 'videotoolbox');
  }
  decodeArgs.push(
    '-i',
    'pipe:0',
    '-an',
    '-sn',
    '-dn',
    '-vf',
    vf,
    '-strict',
    'unofficial',
    '-q:v',
    String(ffmpegQ),
    '-start_number',
    '0',
    '-y',
    join(dir, 'sheet_%d.jpg'),
  );

  await new Promise<void>((resolve, reject) => {
    const demuxer = spawn(ffmpegBin, demuxArgs, { stdio: ['ignore', 'pipe', 'ignore'] });
    const decoder = spawn(ffmpegBin, decodeArgs, { stdio: ['pipe', 'ignore', 'ignore'] });

    let settled = false;
    const finish = (error?: Error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (error) {
        demuxer.kill('SIGKILL');
        decoder.kill('SIGKILL');
        reject(error);
      } else {
        resolve();
      }
    };

    const timer = setTimeout(() => {
      finish(new Error('Trickplay keyframe-drop pipeline timed out'));
    }, timeoutMs);

    decoder.stdin.on('error', () => {});
    demuxer.stdout.on('error', () => {});
    demuxer.stdout.pipe(decoder.stdin);

    demuxer.on('error', (error) => finish(error));
    decoder.on('error', (error) => finish(error));

    let demuxExit: number | null = null;
    let decodeExit: number | null = null;
    let demuxKilledByDecoder = false;
    const checkDone = () => {
      if (demuxExit === null || decodeExit === null) {
        return;
      }
      if (decodeExit === 0 && (demuxExit === 0 || demuxKilledByDecoder)) {
        finish();
      } else {
        finish(new Error(`Trickplay pipeline failed (demux=${demuxExit}, decode=${decodeExit})`));
      }
    };

    demuxer.on('close', (code) => {
      demuxExit = code ?? 1;
      checkDone();
    });
    decoder.on('close', (code) => {
      decodeExit = code ?? 1;
      if (demuxExit === null) {
        demuxKilledByDecoder = true;
        demuxer.kill('SIGTERM');
      }
      checkDone();
    });
  });

  return listSheets(dir);
};

const resetStagingDir = async (stagingDir: string): Promise<void> => {
  await rm(stagingDir, { recursive: true, force: true });
  await mkdir(stagingDir, { recursive: true });
};

const runFfmpegWithFallback = async (
  originalPath: string,
  stagingDir: string,
  plan: TrickplayPlan,
  skipNonKey: boolean,
  timeoutMs: number,
  settings?: TrickplaySettings,
): Promise<string[]> => {
  const useHw = process.platform === 'darwin' && settings?.hardwareAcceleration !== false;
  const ffmpegQ = qualityToFfmpegQ(settings?.quality);
  if (skipNonKey) {
    if (useHw) {
      await resetStagingDir(stagingDir);
      const bsfHw = await runFfmpegKeyframeDropPipeline(originalPath, stagingDir, plan, true, ffmpegQ, timeoutMs).catch(
        () => [],
      );
      if (bsfHw.length > 0) {
        return bsfHw;
      }
    }
    await resetStagingDir(stagingDir);
    const bsfSw = await runFfmpegKeyframeDropPipeline(originalPath, stagingDir, plan, false, ffmpegQ, timeoutMs).catch(
      () => [],
    );
    if (bsfSw.length > 0) {
      return bsfSw;
    }
  }
  if (useHw) {
    await resetStagingDir(stagingDir);
    const hwSheets = await runFfmpegTrickplay(
      originalPath,
      stagingDir,
      plan,
      skipNonKey,
      true,
      ffmpegQ,
      timeoutMs,
    ).catch(() => []);
    if (hwSheets.length > 0) {
      return hwSheets;
    }
  }
  await resetStagingDir(stagingDir);
  return runFfmpegTrickplay(originalPath, stagingDir, plan, skipNonKey, false, ffmpegQ, timeoutMs);
};

const generateTrickplayInternal = async (options: EnsureTrickplayOptions): Promise<TrickplayManifest | null> => {
  const dir = getTrickplayDirectory(options.ownerId, options.assetId);

  if (!options.force) {
    const existing = await readTrickplayManifest(dir);
    if (existing) {
      return existing;
    }
  }

  let duration = options.durationSeconds ?? 0;
  let width = options.width ?? 0;
  let height = options.height ?? 0;

  if (duration <= 0 || width <= 0 || height <= 0) {
    const probed = await probeVideoMetadata(options.originalPath);
    if (probed) {
      if (duration <= 0) {
        duration = probed.duration;
      }
      if (width <= 0 || height <= 0) {
        width = probed.width;
        height = probed.height;
      }
    }
  }

  const plan = chooseTrickplayPlan(duration, width, height, options.settings);
  if (!plan) {
    return null;
  }

  await mkdir(dir, { recursive: true });
  const stagingDir = join(dir, `.staging-${process.pid}-${Date.now()}`);

  try {
    const timeoutMs = computeTrickplayTimeoutMs(duration);
    const candidateKeyframeOnly = shouldSkipNonKeyframes(plan.interval, duration, width, height);
    let tryKeyframeOnly = false;
    if (candidateKeyframeOnly) {
      const coverage = await probeKeyframeCoverage(options.originalPath, duration);
      tryKeyframeOnly = hasAdequateKeyframeDensity(coverage, plan, duration);
    }

    let sheets = tryKeyframeOnly
      ? await runFfmpegWithFallback(options.originalPath, stagingDir, plan, true, timeoutMs, options.settings).catch(
          () => [],
        )
      : [];
    const expectedSheets = Math.max(1, Math.ceil(plan.expectedCount / (plan.cols * plan.rows)));
    if (sheets.length > 0 && tryKeyframeOnly && plan.expectedCount >= 3) {
      const sampleStat = await stat(join(stagingDir, sheets[0])).catch(() => null);
      if (!sampleStat || sampleStat.size < 5120 || sheets.length < expectedSheets) {
        sheets = [];
      }
    }
    if (sheets.length === 0) {
      sheets = await runFfmpegWithFallback(options.originalPath, stagingDir, plan, false, timeoutMs, options.settings);
    }
    if (sheets.length === 0) {
      return null;
    }

    const firstStat = await stat(join(stagingDir, sheets[0])).catch(() => null);
    if (!firstStat || firstStat.size === 0) {
      return null;
    }

    const existingSheets = await listSheets(dir).catch(() => []);
    const nextSheets = new Set(sheets);
    await Promise.all(sheets.map((file) => rename(join(stagingDir, file), join(dir, file))));
    await Promise.all(
      existingSheets.filter((file) => !nextSheets.has(file)).map((file) => rm(join(dir, file), { force: true })),
    );

    const maxTilesOnSheets = sheets.length * plan.cols * plan.rows;
    const manifest: TrickplayManifest = {
      version: TRICKPLAY_VERSION,
      interval: plan.interval,
      width: plan.width,
      height: plan.height,
      cols: plan.cols,
      rows: plan.rows,
      count: Math.min(plan.expectedCount, maxTilesOnSheets),
      sheets: sheets.length,
      generatedAt: Date.now(),
    };

    const tmpPath = join(dir, `${MANIFEST_FILENAME}.tmp`);
    await writeFile(tmpPath, JSON.stringify(manifest), 'utf8');
    await rename(tmpPath, join(dir, MANIFEST_FILENAME));

    return manifest;
  } finally {
    await rm(stagingDir, { recursive: true, force: true }).catch(() => {});
  }
};

export const ensureTrickplay = async (options: EnsureTrickplayOptions): Promise<TrickplayManifest | null> => {
  const key = options.assetId;
  const active = inFlight.get(key);
  if (active) {
    return active;
  }

  const promise = generateTrickplayInternal(options).finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, promise);
  return promise;
};
