import { toastManager } from '@immich/ui';

const STORAGE_KEY = 'immich_chunk_reload_state';
const COOLDOWN_MS = 5000;
const WINDOW_MS = 60_000;
const MAX_RELOAD_ATTEMPTS = 2;

type ReloadState = {
  count: number;
  lastAt: number;
};

let exhaustedNoticeShown = false;

const readState = (): ReloadState => {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { count: 0, lastAt: 0 };
    }
    const parsed = JSON.parse(raw) as Partial<ReloadState>;
    const count = typeof parsed.count === 'number' && Number.isFinite(parsed.count) ? parsed.count : 0;
    const lastAt = typeof parsed.lastAt === 'number' && Number.isFinite(parsed.lastAt) ? parsed.lastAt : 0;
    return { count, lastAt };
  } catch {
    return { count: 0, lastAt: 0 };
  }
};

const writeState = (state: ReloadState) => {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota or private-mode errors
  }
};

export const clearChunkReloadState = () => {
  exhaustedNoticeShown = false;
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
};

export const isChunkLoadError = (error: unknown): boolean => {
  const message =
    typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string'
      ? error.message
      : '';
  return (
    message.includes('Failed to fetch dynamically imported module') ||
    message.includes('Importing a module script failed') ||
    message.includes('error loading dynamically imported module')
  );
};

export const attemptChunkReload = (
  reason: unknown,
  options: { now?: number; reload?: () => void; onExhausted?: () => void } = {},
): boolean => {
  if (typeof window === 'undefined') {
    return false;
  }

  console.warn('[chunk-reload] Dynamic chunk load failed:', reason);

  const now = options.now ?? Date.now();
  const reload = options.reload ?? (() => window.location.reload());
  const onExhausted =
    options.onExhausted ??
    (() => {
      if (!exhaustedNoticeShown) {
        exhaustedNoticeShown = true;
        toastManager.warning('A new version is available — please reload the page to update.', { timeout: 0 });
      }
    });

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    onExhausted();
    return false;
  }

  const prev = readState();
  const count = now - prev.lastAt > WINDOW_MS ? 0 : prev.count;

  if (count >= MAX_RELOAD_ATTEMPTS) {
    onExhausted();
    return false;
  }

  if (prev.lastAt > 0 && now - prev.lastAt <= COOLDOWN_MS) {
    return false;
  }

  writeState({ count: count + 1, lastAt: now });
  reload();
  return true;
};
