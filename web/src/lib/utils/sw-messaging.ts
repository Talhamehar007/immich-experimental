import { ServiceWorkerMessenger } from './sw-messenger';

const hasServiceWorker = globalThis.isSecureContext && 'serviceWorker' in navigator;
const messenger = hasServiceWorker ? new ServiceWorkerMessenger(navigator.serviceWorker) : undefined;
const activeImageUrlRefs = new Map<string, number>();

export function acquireImageUrl(url: string | undefined | null) {
  if (!url) {
    return;
  }
  activeImageUrlRefs.set(url, (activeImageUrlRefs.get(url) ?? 0) + 1);
}

export function releaseImageUrl(url: string | undefined | null) {
  if (!url) {
    return;
  }
  const current = activeImageUrlRefs.get(url) ?? 0;
  if (current > 1) {
    activeImageUrlRefs.set(url, current - 1);
    return;
  }
  activeImageUrlRefs.delete(url);
}

export function cancelImageUrl(
  url: string | undefined | null,
  sendCancel: (url: string) => void = (u) => messenger?.send('cancel', { url: u, canceledAt: Date.now() }),
) {
  if (!url) {
    return;
  }
  const current = activeImageUrlRefs.get(url) ?? 0;
  if (current > 1) {
    activeImageUrlRefs.set(url, current - 1);
    return;
  }
  activeImageUrlRefs.delete(url);
  sendCancel(url);
}
