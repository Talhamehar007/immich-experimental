import { execFile, spawn } from 'node:child_process';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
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
}

export interface TrickplayPlan {
  interval: number;
  width: number;
  height: number;
  cols: number;
  rows: number;
  expectedCount: number;
}

export interface EnsureTrickplayOptions {
  assetId: string;
  ownerId: string;
  originalPath: string;
  durationSeconds?: number;
  width?: number;
  height?: number;
  force?: boolean;
}

const TRICKPLAY_VERSION = 2;
const MAX_TILE_DIMENSION = 320;
const MAX_GRID_SIDE = 10;
const MAX_TOTAL_TILES = 1200;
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

export const shouldSkipNonKeyframes = (
  interval: number,
  durationSeconds = 0,
  width = 0,
  height = 0,
): boolean => interval >= 2 || durationSeconds > 20 || Math.max(width, height) >= 2160;

export const chooseTrickplayPlan = (
  durationSeconds: number,
  videoWidth?: number | null,
  videoHeight?: number | null,
): TrickplayPlan | null => {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return null;
  }

  let interval: number;
  if (durationSeconds <= 20) {
    interval = 0.5;
  } else if (durationSeconds <= 120) {
    interval = 1;
  } else if (durationSeconds <= 600) {
    interval = 2;
  } else if (durationSeconds <= 1800) {
    interval = 4;
  } else {
    interval = 5;
  }

  if (Math.ceil(durationSeconds / interval) > MAX_TOTAL_TILES) {
    interval = Math.ceil(durationSeconds / MAX_TOTAL_TILES);
  }

  const expectedCount = Math.max(1, Math.min(MAX_TOTAL_TILES, Math.floor(durationSeconds / interval)));
  const cols = Math.min(MAX_GRID_SIDE, expectedCount);
  const rows = Math.min(MAX_GRID_SIDE, Math.max(1, Math.ceil(expectedCount / cols)));

  let width = MAX_TILE_DIMENSION;
  let height = 180;
  if (videoWidth && videoHeight && videoWidth > 0 && videoHeight > 0) {
    const ratio = videoWidth / videoHeight;
    if (ratio >= 1) {
      width = MAX_TILE_DIMENSION;
      height = toEven(MAX_TILE_DIMENSION / ratio, 64);
    } else {
      height = MAX_TILE_DIMENSION;
      width = toEven(MAX_TILE_DIMENSION * ratio, 64);
    }
  }

  return { interval, width, height, cols, rows, expectedCount };
};

export const getTrickplayDirectory = (ownerId: string, assetId: string): string =>
  StorageCore.getTrickplayFolder({ ownerId, id: assetId });

export const getTrickplaySheetPath = (dir: string, sheetIndex: number): string =>
  join(dir, `sheet_${sheetIndex}.jpg`);

export const readTrickplayManifest = async (dir: string): Promise<TrickplayManifest | null> => {
  try {
    const raw = await readFile(join(dir, MANIFEST_FILENAME), 'utf8');
    const parsed = JSON.parse(raw) as TrickplayManifest;
    if (
      parsed &&
      parsed.version === TRICKPLAY_VERSION &&
      parsed.sheets > 0 &&
      parsed.count > 0 &&
      parsed.width > 0 &&
      parsed.height > 0
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
};

const resolveFfmpegBinary = (): string => process.env.IMMICH_REAL_FFMPEG || 'ffmpeg';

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
    const rotation = Math.abs(Number(stream?.side_data_list?.find((s) => s.rotation !== undefined)?.rotation ?? 0));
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
    `fps=${formatFpsExpr(plan.interval)}:round=down`,
    `scale=${plan.width}:${plan.height}:force_original_aspect_ratio=decrease:flags=fast_bilinear`,
    `pad=${plan.width}:${plan.height}:(ow-iw)/2:(oh-ih)/2:black`,
    `tile=${plan.cols}x${plan.rows}`,
  ].join(',');

const runFfmpegTrickplay = async (
  originalPath: string,
  dir: string,
  plan: TrickplayPlan,
  skipNonKey: boolean,
  useVideoToolbox: boolean,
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
    '-q:v',
    '5',
    '-start_number',
    '0',
    '-y',
    join(dir, 'sheet_%d.jpg'),
  );

  await execFileAsync(resolveFfmpegBinary(), args, { timeout: 120_000 });
  return listSheets(dir);
};

const runFfmpegKeyframeDropPipeline = async (
  originalPath: string,
  dir: string,
  plan: TrickplayPlan,
  useVideoToolbox: boolean,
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
    '-q:v',
    '5',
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
    }, 120_000);

    decoder.stdin.on('error', () => {});
    demuxer.stdout.on('error', () => {});
    demuxer.stdout.pipe(decoder.stdin);

    demuxer.on('error', (error) => finish(error));
    decoder.on('error', (error) => finish(error));

    let demuxExit: number | null = null;
    let decodeExit: number | null = null;
    const checkDone = () => {
      if (demuxExit === null || decodeExit === null) {
        return;
      }
      if (decodeExit === 0) {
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
        demuxer.kill('SIGTERM');
      }
      checkDone();
    });
  });

  return listSheets(dir);
};

const runFfmpegWithFallback = async (
  originalPath: string,
  dir: string,
  plan: TrickplayPlan,
  skipNonKey: boolean,
): Promise<string[]> => {
  const isDarwin = process.platform === 'darwin';
  if (skipNonKey) {
    if (isDarwin) {
      const bsfHw = await runFfmpegKeyframeDropPipeline(originalPath, dir, plan, true).catch(() => []);
      if (bsfHw.length > 0) {
        return bsfHw;
      }
    }
    const bsfSw = await runFfmpegKeyframeDropPipeline(originalPath, dir, plan, false).catch(() => []);
    if (bsfSw.length > 0) {
      return bsfSw;
    }
  }
  if (isDarwin) {
    const hwSheets = await runFfmpegTrickplay(originalPath, dir, plan, skipNonKey, true).catch(() => []);
    if (hwSheets.length > 0) {
      return hwSheets;
    }
  }
  return runFfmpegTrickplay(originalPath, dir, plan, skipNonKey, false);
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

  const plan = chooseTrickplayPlan(duration, width, height);
  if (!plan) {
    return null;
  }

  await mkdir(dir, { recursive: true });
  const existingSheets = await listSheets(dir).catch(() => []);
  await Promise.all(existingSheets.map((file) => rm(join(dir, file), { force: true })));

  const tryKeyframeOnly = shouldSkipNonKeyframes(plan.interval, duration, width, height);
  let sheets = tryKeyframeOnly
    ? await runFfmpegWithFallback(options.originalPath, dir, plan, true).catch(() => [])
    : [];
  if (sheets.length > 0 && tryKeyframeOnly && plan.expectedCount >= 3) {
    const sampleStat = await stat(join(dir, sheets[0])).catch(() => null);
    if (!sampleStat || sampleStat.size < 5120) {
      sheets = [];
    }
  }
  if (sheets.length === 0) {
    sheets = await runFfmpegWithFallback(options.originalPath, dir, plan, false);
  }
  if (sheets.length === 0) {
    return null;
  }

  const firstStat = await stat(join(dir, sheets[0])).catch(() => null);
  if (!firstStat || firstStat.size === 0) {
    return null;
  }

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
  };

  const tmpPath = join(dir, `${MANIFEST_FILENAME}.tmp`);
  await writeFile(tmpPath, JSON.stringify(manifest), 'utf8');
  await rename(tmpPath, join(dir, MANIFEST_FILENAME));

  return manifest;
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
