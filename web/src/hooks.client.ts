import { isHttpError, type ApiHttpError } from '@immich/sdk';
import type { ClientCaughtError, HandleClientError } from '@sveltejs/kit/hooks';

const DEFAULT_MESSAGE = 'Hmm, not sure about that. Check the logs or open a ticket?';

const parseHTTPError = (httpError: ApiHttpError) => {
  const statusCode = httpError?.status || httpError?.data?.statusCode || 500;
  const message = httpError?.data?.message || (httpError?.data && String(httpError.data)) || httpError?.message;

  console.log({
    status: statusCode,
    response: httpError?.data || 'No data',
  });

  return {
    message: message || DEFAULT_MESSAGE,
    code: statusCode,
    stack: httpError?.stack,
  };
};

const parseError = ({ kind, error }: ClientCaughtError) => {
  if (kind === 'unknown') {
    if (isHttpError(error)) {
      return parseHTTPError(error);
    }
    console.error(error);
    return;
  }

  return {
    message: error.message || DEFAULT_MESSAGE,
    code: error.status,
  };
};

const isChunkLoadError = (caught: ClientCaughtError): boolean => {
  const error = caught.error as { message?: string } | undefined;
  const message = error?.message ?? '';
  return (
    message.includes('Failed to fetch dynamically imported module') ||
    message.includes('Importing a module script failed') ||
    message.includes('error loading dynamically imported module')
  );
};

export const handleError: HandleClientError = (caught) => {
  if (isChunkLoadError(caught) && typeof window !== 'undefined') {
    const lastReload = Number(sessionStorage.getItem('immich_chunk_reload_time') || 0);
    const now = Date.now();
    if (now - lastReload > 5000) {
      sessionStorage.setItem('immich_chunk_reload_time', String(now));
      window.location.reload();
      return {
        message: 'Updating application...',
        code: 0,
      };
    }
  }

  const result = parseError(caught);
  console.error(`[hooks.client.ts]:handleError ${result?.message}`, caught.error);
  return result;
};
