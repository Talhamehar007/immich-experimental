type PendingRequest = {
  controller: AbortController;
  promise: Promise<Response>;
  cleanupTimeout?: ReturnType<typeof setTimeout>;
  startedAt: number;
  settled: boolean;
};

const pendingRequests = new Map<string, PendingRequest>();

const getRequestKey = (request: URL | Request): string => (request instanceof URL ? request.href : request.url);

const CANCELATION_MESSAGE = 'Request canceled by application';
const CLEANUP_TIMEOUT_MS = 30_000;
const MAX_CACHED_REQUESTS = 100;

const evictOldestSettled = () => {
  if (pendingRequests.size <= MAX_CACHED_REQUESTS) {
    return;
  }
  for (const [key, entry] of pendingRequests) {
    if (pendingRequests.size <= MAX_CACHED_REQUESTS) {
      break;
    }
    if (!entry.settled) {
      continue;
    }
    if (entry.cleanupTimeout) {
      clearTimeout(entry.cleanupTimeout);
    }
    pendingRequests.delete(key);
  }
};

export const clearPendingRequests = () => {
  for (const pending of pendingRequests.values()) {
    if (pending.cleanupTimeout) {
      clearTimeout(pending.cleanupTimeout);
    }
  }
  pendingRequests.clear();
};

export const handleFetch = async (request: URL | Request): Promise<Response> => {
  const requestKey = getRequestKey(request);
  const existing = pendingRequests.get(requestKey);

  if (existing) {
    return existing.promise.then((response) => response.clone());
  }

  const pendingRequest: PendingRequest = {
    controller: new AbortController(),
    promise: undefined as unknown as Promise<Response>,
    cleanupTimeout: undefined,
    startedAt: Date.now(),
    settled: false,
  };
  pendingRequests.set(requestKey, pendingRequest);

  pendingRequest.promise = fetch(request, { signal: pendingRequest.controller.signal })
    .then((response) => {
      pendingRequest.settled = true;
      if (!response.ok || response.status === 204) {
        if (pendingRequests.get(requestKey) === pendingRequest) {
          pendingRequests.delete(requestKey);
        }
      } else if (pendingRequests.get(requestKey) === pendingRequest) {
        pendingRequest.cleanupTimeout = setTimeout(() => {
          if (pendingRequests.get(requestKey) === pendingRequest) {
            pendingRequests.delete(requestKey);
          }
        }, CLEANUP_TIMEOUT_MS);
        evictOldestSettled();
      }
      return response;
    })
    .catch((error: unknown) => {
      pendingRequest.settled = true;
      if (pendingRequests.get(requestKey) === pendingRequest) {
        pendingRequests.delete(requestKey);
      }
      const standardError = error instanceof Error ? error : new Error(String(error));
      if (standardError.name === 'AbortError' || standardError.message === CANCELATION_MESSAGE) {
        return new Response(undefined, { status: 204 });
      }
      throw standardError;
    });

  return pendingRequest.promise.then((response) => response.clone());
};

export const handleCancel = (url: URL, canceledAt?: number) => {
  const requestKey = getRequestKey(url);

  const pendingRequest = pendingRequests.get(requestKey);
  if (!pendingRequest) {
    return;
  }
  if (pendingRequest.settled) {
    return;
  }
  if (canceledAt !== undefined && pendingRequest.startedAt > canceledAt) {
    return;
  }

  pendingRequest.controller.abort(CANCELATION_MESSAGE);
  if (pendingRequest.cleanupTimeout) {
    clearTimeout(pendingRequest.cleanupTimeout);
  }
  pendingRequests.delete(requestKey);
};
