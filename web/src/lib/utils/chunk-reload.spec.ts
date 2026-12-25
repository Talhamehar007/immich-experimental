import { attemptChunkReload, clearChunkReloadState, isChunkLoadError } from '#lib/utils/chunk-reload.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('chunk-reload', () => {
  beforeEach(() => {
    clearChunkReloadState();
  });

  it('detects dynamic import chunk load errors', () => {
    expect(isChunkLoadError(new Error('Failed to fetch dynamically imported module: /_app/x.js'))).toBe(true);
    expect(isChunkLoadError(new Error('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('Network timeout'))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });

  it('caps reloads at 2 attempts and invokes onExhausted instead of looping forever', () => {
    const reload = vi.fn();
    const onExhausted = vi.fn();

    expect(attemptChunkReload(new Error('chunk'), { now: 10_000, reload, onExhausted })).toBe(true);
    expect(attemptChunkReload(new Error('chunk'), { now: 12_000, reload, onExhausted })).toBe(false);
    expect(attemptChunkReload(new Error('chunk'), { now: 16_000, reload, onExhausted })).toBe(true);
    expect(attemptChunkReload(new Error('chunk'), { now: 22_000, reload, onExhausted })).toBe(false);

    expect(reload).toHaveBeenCalledTimes(2);
    expect(onExhausted).toHaveBeenCalledTimes(1);
  });
});
