import { mp4FaststartPlan, type Mp4FaststartPlan } from '@immich/native-core';
import type { Request, Response } from 'express';
import { createReadStream } from 'node:fs';
import { stat as fsStat } from 'node:fs/promises';
import { extname } from 'node:path';
import type { ImmichFileResponse } from 'src/utils/file.js';

const FASTSTART_EXTENSIONS = new Set(['.mp4', '.m4v', '.mov']);
const MAX_CACHE_ENTRIES = 32;
const MAX_CACHE_BYTES = 32 * 1024 * 1024;

type CacheEntry = {
  plan: Mp4FaststartPlan | null;
  bytes: number;
};

export type VirtualSlice = { type: 'buffer'; data: Buffer } | { type: 'file'; start: number; end: number };

const planCache = new Map<string, CacheEntry>();
let cachedBytes = 0;

function setCachedPlan(key: string, plan: Mp4FaststartPlan | null) {
  const existing = planCache.get(key);
  if (existing) {
    cachedBytes -= existing.bytes;
    planCache.delete(key);
  }
  const bytes = plan ? plan.moov.length : 0;
  if (bytes > MAX_CACHE_BYTES) {
    return;
  }
  while (planCache.size >= MAX_CACHE_ENTRIES || cachedBytes + bytes > MAX_CACHE_BYTES) {
    const oldestKey = planCache.keys().next().value;
    if (!oldestKey) {
      break;
    }
    const oldest = planCache.get(oldestKey);
    if (oldest) {
      cachedBytes -= oldest.bytes;
    }
    planCache.delete(oldestKey);
  }
  planCache.set(key, { plan, bytes });
  cachedBytes += bytes;
}

export function clearFaststartCache() {
  planCache.clear();
  cachedBytes = 0;
}

async function getFaststartPlan(filePath: string, size: number, mtimeMs: number): Promise<Mp4FaststartPlan | null> {
  if (!FASTSTART_EXTENSIONS.has(extname(filePath).toLowerCase())) {
    return null;
  }
  const key = `${filePath}:${size}:${mtimeMs}`;
  const cached = planCache.get(key);
  if (cached !== undefined) {
    planCache.delete(key);
    planCache.set(key, cached);
    return cached.plan;
  }
  let plan: Mp4FaststartPlan | null;
  try {
    plan = await mp4FaststartPlan(filePath);
  } catch {
    plan = null;
  }
  setCachedPlan(key, plan);
  return plan;
}

export function resolveVirtualSlices(plan: Mp4FaststartPlan, rangeStart: number, rangeEnd: number): VirtualSlice[] {
  const slices: VirtualSlice[] = [];
  const { insertOffset, moovOffset, moovSize, fileSize, moov } = plan;

  const regions: Array<
    { vStart: number; vEnd: number; type: 'buffer' } | { vStart: number; vEnd: number; type: 'file'; fileStart: number }
  > = [
    { vStart: 0, vEnd: insertOffset, type: 'file', fileStart: 0 },
    { vStart: insertOffset, vEnd: insertOffset + moovSize, type: 'buffer' },
    { vStart: insertOffset + moovSize, vEnd: moovOffset + moovSize, type: 'file', fileStart: insertOffset },
    { vStart: moovOffset + moovSize, vEnd: fileSize, type: 'file', fileStart: moovOffset + moovSize },
  ];

  const reqEndExclusive = rangeEnd + 1;
  for (const region of regions) {
    if (region.vEnd <= region.vStart) {
      continue;
    }
    const overlapStart = Math.max(rangeStart, region.vStart);
    const overlapEnd = Math.min(reqEndExclusive, region.vEnd);
    if (overlapStart >= overlapEnd) {
      continue;
    }
    const offsetInRegion = overlapStart - region.vStart;
    const length = overlapEnd - overlapStart;
    if (region.type === 'buffer') {
      slices.push({ type: 'buffer', data: moov.subarray(offsetInRegion, offsetInRegion + length) });
    } else {
      const fileStart = region.fileStart + offsetInRegion;
      slices.push({ type: 'file', start: fileStart, end: fileStart + length - 1 });
    }
  }

  return slices;
}

const parseIntStrict = (value: string): number => (/^\d+$/.test(value) ? Number(value) : NaN);

export function parseSingleByteRange(
  rangeHeader: string | undefined,
  totalSize: number,
): 'unsatisfiable' | 'fallback-full' | { start: number; end: number; partial: boolean } {
  if (!rangeHeader) {
    return { start: 0, end: totalSize - 1, partial: false };
  }
  const match = /^bytes=([^,]+)$/.exec(rangeHeader.trim());
  if (!match) {
    return 'fallback-full';
  }
  const [rawStart, rawEnd] = match[1].split('-', 2);
  if (rawStart === '' && rawEnd === '') {
    return 'unsatisfiable';
  }
  let start: number;
  let end: number;
  if (rawStart === '') {
    const suffix = parseIntStrict(rawEnd);
    if (!Number.isFinite(suffix) || suffix <= 0) {
      return 'unsatisfiable';
    }
    start = Math.max(0, totalSize - suffix);
    end = totalSize - 1;
  } else {
    start = parseIntStrict(rawStart);
    end = rawEnd === '' ? totalSize - 1 : parseIntStrict(rawEnd);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize || end < start) {
      return 'unsatisfiable';
    }
    end = Math.min(end, totalSize - 1);
  }
  return { start, end, partial: true };
}

function streamFileSlice(filePath: string, start: number, end: number, res: Response, isAborted: () => boolean) {
  return new Promise<void>((resolve, reject) => {
    if (isAborted()) {
      resolve();
      return;
    }
    const stream = createReadStream(filePath, { start, end, highWaterMark: 256 * 1024 });
    const onClose = () => {
      stream.destroy();
      resolve();
    };
    res.once('close', onClose);
    stream.on('data', (chunk: Buffer) => {
      if (isAborted()) {
        stream.destroy();
        return;
      }
      if (res.write(chunk)) {
        return;
      }

      stream.pause();
      res.once('drain', () => {
        if (!isAborted()) {
          stream.resume();
        }
      });
    });
    stream.on('error', (error) => {
      res.off('close', onClose);
      reject(error);
    });
    stream.on('end', () => {
      res.off('close', onClose);
      resolve();
    });
  });
}

function writeBufferSlice(data: Buffer, res: Response, isAborted: () => boolean) {
  return new Promise<void>((resolve) => {
    if (isAborted()) {
      resolve();
      return;
    }
    if (res.write(data)) {
      resolve();
      return;
    }
    const done = () => {
      res.off('drain', done);
      res.off('close', done);
      resolve();
    };
    res.once('drain', done);
    res.once('close', done);
  });
}

export async function trySendFaststartVideo(
  req: Request,
  res: Response,
  file: ImmichFileResponse,
  cacheControlHeader: string | null,
): Promise<boolean> {
  const stat = await fsStat(file.path);
  const plan = await getFaststartPlan(file.path, stat.size, stat.mtimeMs);
  if (!plan || plan.fileSize <= 0) {
    return false;
  }

  const totalSize = plan.fileSize;
  const etag = `W/"fs-${stat.size}-${Math.trunc(stat.mtimeMs)}"`;
  res.setHeader('ETag', etag);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', file.contentType);
  if (cacheControlHeader) {
    res.setHeader('Cache-Control', cacheControlHeader);
  }
  if (file.fileName) {
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`);
  }

  if (req.headers['if-none-match'] === etag) {
    res.status(304).end();
    return true;
  }

  const ifRange = req.headers['if-range'];
  let allowRange = true;
  if (typeof ifRange === 'string' && ifRange.trim().length > 0) {
    const trimmed = ifRange.trim();
    if (trimmed.startsWith('"') || trimmed.startsWith('W/"')) {
      allowRange = trimmed === etag;
    } else {
      const parsedDate = Date.parse(trimmed);
      allowRange = Number.isFinite(parsedDate) && Math.floor(stat.mtimeMs / 1000) <= Math.floor(parsedDate / 1000);
    }
  }

  const parsedRange = allowRange ? parseSingleByteRange(req.headers.range, totalSize) : 'fallback-full';
  if (parsedRange === 'unsatisfiable') {
    res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
    return true;
  }

  const range = parsedRange === 'fallback-full' ? { start: 0, end: totalSize - 1, partial: false } : parsedRange;

  const contentLength = range.end - range.start + 1;
  res.setHeader('Content-Length', String(contentLength));
  if (range.partial) {
    res.status(206);
    res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${totalSize}`);
  } else {
    res.status(200);
  }

  if (req.method === 'HEAD') {
    res.end();
    return true;
  }

  let aborted = false;
  const onClose = () => {
    aborted = true;
  };
  res.once('close', onClose);

  try {
    const slices = resolveVirtualSlices(plan, range.start, range.end);
    for (const slice of slices) {
      if (aborted) {
        break;
      }
      if (slice.type === 'buffer') {
        await writeBufferSlice(slice.data, res, () => aborted);
      } else {
        await streamFileSlice(file.path, slice.start, slice.end, res, () => aborted);
      }
    }
    if (!aborted && !res.writableEnded) {
      res.end();
    }
  } finally {
    res.off('close', onClose);
  }

  return true;
}
