import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearPendingRequests, handleCancel, handleFetch } from './request';

describe('service-worker thumbnail request manager', () => {
  afterEach(() => {
    clearPendingRequests();
    vi.restoreAllMocks();
  });

  it('does not cache 404/500 responses so subsequent requests recover immediately', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('not found', { status: 404 }))
      .mockResolvedValueOnce(new Response('ok-image', { status: 200 }));

    const url = new URL('http://127.0.0.1:3283/api/assets/11111111-1111-4111-8111-111111111111/thumbnail');
    const first = await handleFetch(url);
    expect(first.status).toBe(404);

    const second = await handleFetch(url);
    expect(second.status).toBe(200);
    expect(await second.text()).toBe('ok-image');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('does not cache rejected network errors so subsequent retries hit network', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response('recovered', { status: 200 }));

    const url = new URL('http://127.0.0.1:3283/api/assets/22222222-2222-4222-8222-222222222222/thumbnail');
    await expect(handleFetch(url)).rejects.toThrow('Failed to fetch');

    const second = await handleFetch(url);
    expect(second.status).toBe(200);
    expect(await second.text()).toBe('recovered');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('ignores stale cancel messages with canceledAt older than the active request', async () => {
    let resolveFetch!: (res: Response) => void;
    let capturedSignal: AbortSignal | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation((_req, init) => {
      capturedSignal = init?.signal ?? undefined;
      return new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      });
    });

    const url = new URL('http://127.0.0.1:3283/api/assets/33333333-3333-4333-8333-333333333333/thumbnail');
    const staleTimestamp = Date.now() - 500;
    const pending = handleFetch(url);

    handleCancel(url, staleTimestamp);
    expect(capturedSignal?.aborted).toBe(false);

    resolveFetch(new Response('fresh', { status: 200 }));
    const res = await pending;
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('fresh');
  });

  it('does not abort or evict an already settled 200 response on cancel', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('cached-ok', { status: 200 }));

    const url = new URL('http://127.0.0.1:3283/api/assets/44444444-4444-4444-8444-444444444444/thumbnail');
    const first = await handleFetch(url);
    expect(first.status).toBe(200);

    handleCancel(url, Date.now() + 100);

    const second = await handleFetch(url);
    expect(second.status).toBe(200);
    expect(await second.text()).toBe('cached-ok');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('evicts oldest settled responses once the bounded cache limit is exceeded', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation((req) => Promise.resolve(new Response(String(req), { status: 200 })));

    const firstUrl = new URL('http://127.0.0.1:3283/api/assets/00000000-0000-4000-8000-000000000000/thumbnail');
    await handleFetch(firstUrl);

    for (let i = 1; i <= 105; i++) {
      const suffix = String(i).padStart(12, '0');
      await handleFetch(new URL(`http://127.0.0.1:3283/api/assets/00000000-0000-4000-8000-${suffix}/thumbnail`));
    }

    await handleFetch(firstUrl);
    expect(fetchSpy).toHaveBeenCalledTimes(107);
  });
});
