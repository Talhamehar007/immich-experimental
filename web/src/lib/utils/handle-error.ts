import { isHttpError } from '@immich/sdk';
import { toastManager } from '@immich/ui';

type ValidationErrorItem = { path: string[]; message: string };

function formatErrorPayload(raw: unknown): string | undefined {
  let data = raw;
  if (typeof data === 'string') {
    const trimmed = data.trim();
    if (!trimmed) {
      return;
    }
    try {
      data = JSON.parse(trimmed);
    } catch {
      return trimmed;
    }
  }

  if (!data || typeof data !== 'object') {
    return;
  }

  const record = data as { message?: unknown; errors?: unknown };
  const message = Array.isArray(record.message)
    ? record.message.filter((item): item is string => typeof item === 'string').join(', ')
    : typeof record.message === 'string'
      ? record.message
      : '';

  if (Array.isArray(record.errors) && record.errors.length > 0) {
    const details = (record.errors as ValidationErrorItem[])
      .map(({ path, message: errMessage }) => {
        const field = (path ?? [])
          .map((segment, i) => (/^\d+$/.test(segment) ? `[${segment}]` : i === 0 ? segment : `.${segment}`))
          .join('');
        return field ? `${field}: ${errMessage}` : errMessage;
      })
      .join(', ');
    return message ? `${message}: ${details}` : details;
  }

  return message || undefined;
}

export function getServerErrorMessage(error: unknown): string | undefined {
  if (error && typeof error === 'object' && 'statusCode' in error && 'details' in error) {
    const apiError = error as { statusCode?: number; details?: unknown; message?: unknown };
    const fromDetails = formatErrorPayload(apiError.details);
    if (fromDetails) {
      return fromDetails;
    }
    if (typeof apiError.message === 'string' && apiError.message.trim()) {
      return apiError.message;
    }
    return;
  }

  if (!isHttpError(error)) {
    return;
  }

  return (
    formatErrorPayload(error.data) || (typeof error.message === 'string' && error.message ? error.message : undefined)
  );
}

function standardizeError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error));
}

export function handleError(error: unknown, localizedMessage: string, options?: { notify?: boolean }) {
  const { notify = true } = options ?? {};
  const standardizedError = standardizeError(error);
  if (standardizedError.name === 'AbortError') {
    return;
  }

  console.error(`[handleError]: ${standardizedError}`, error, standardizedError.stack);

  try {
    const MAX_LENGTH = 120;

    let serverMessage = getServerErrorMessage(error);

    if (serverMessage) {
      if (serverMessage.length > MAX_LENGTH) {
        const truncated = serverMessage.slice(0, MAX_LENGTH);
        const lastSpace = truncated.lastIndexOf(' ');

        serverMessage = `${truncated.slice(0, lastSpace > 0 ? lastSpace : MAX_LENGTH).trimEnd()}…`;
      }

      serverMessage += '\n(Immich Server Error)';
    }

    const errorMessage = serverMessage || localizedMessage;

    if (notify) {
      toastManager.danger(errorMessage);
    }

    return errorMessage;
  } catch (error) {
    console.error(error);
    return localizedMessage;
  }
}

export async function handleErrorAsync<T>(fn: () => Promise<T>, localizedMessage: string): Promise<T | undefined> {
  try {
    return await fn();
  } catch (error: unknown) {
    handleError(error, localizedMessage);
    return;
  }
}
