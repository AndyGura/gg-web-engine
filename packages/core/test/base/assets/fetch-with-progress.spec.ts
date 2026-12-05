import {
  DEFAULT_FETCH_STALL_TIMEOUT,
  fetchWithProgress,
  HttpStatusError,
  imageBlob,
  isAbortError,
  isTransientLoadError,
} from '../../../src';
import { mockFetch, restoreFetch } from '../../mocks/fetch.mock';

describe('fetchWithProgress', () => {
  afterEach(() => restoreFetch());

  it('returns the whole file and reports bytes against Content-Length', async () => {
    mockFetch({ 'a.bin': { data: new Uint8Array([1, 2, 3, 4, 5, 6]), chunks: 3 } });
    const calls: [number, number | null, boolean][] = [];
    const result = await fetchWithProgress('a.bin', (loaded, total, done) => calls.push([loaded, total, done]));
    expect([...new Uint8Array(result)]).toEqual([1, 2, 3, 4, 5, 6]);
    expect(calls).toEqual([
      [2, 6, false],
      [4, 6, false],
      [6, 6, false],
      [6, 6, true],
    ]);
  });

  it('reports an unknown total until the download is complete when Content-Length is missing', async () => {
    mockFetch({ 'a.bin': { data: 'abcd', chunks: 2, contentLength: false } });
    const calls: [number, number | null, boolean][] = [];
    await fetchWithProgress('a.bin', (loaded, total, done) => calls.push([loaded, total, done]));
    expect(calls).toEqual([
      [2, null, false],
      [4, null, false],
      [4, 4, true],
    ]);
  });

  it('works without a progress callback', async () => {
    mockFetch({ 'a.txt': 'hello' });
    const result = await fetchWithProgress('a.txt');
    expect(new TextDecoder().decode(result)).toBe('hello');
  });

  it('rejects on a non-2xx response', async () => {
    mockFetch({});
    await expect(fetchWithProgress('missing.bin')).rejects.toThrow('Failed to load "missing.bin": 404 Not Found');
  });

  it('rejects with an HttpStatusError carrying the status', async () => {
    mockFetch({ 'busy.bin': { data: '', status: 503 } });
    const error = await fetchWithProgress('busy.bin').catch(e => e);
    expect(error).toBeInstanceOf(HttpStatusError);
    expect(error.url).toBe('busy.bin');
    expect(error.status).toBe(503);
    expect(isTransientLoadError(error)).toBe(true);
    const missing = await fetchWithProgress('missing.bin').catch(e => e);
    expect(missing.status).toBe(404);
    expect(isTransientLoadError(missing)).toBe(false);
  });

  it('rejects with an AbortError when already aborted, without fetching', async () => {
    const fetch = mockFetch({ 'a.txt': 'hello' });
    const controller = new AbortController();
    controller.abort();
    const error = await fetchWithProgress('a.txt', undefined, controller.signal).catch(e => e);
    expect(isAbortError(error)).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects with an AbortError when aborted mid-download', async () => {
    const fetch = mockFetch({ 'a.txt': { data: 'hello world', chunks: 4 } });
    fetch.hold();
    const controller = new AbortController();
    const onBytes = jest.fn();
    const promise = fetchWithProgress('a.txt', onBytes, controller.signal).catch(e => e);
    await Promise.resolve();
    controller.abort();
    fetch.release();
    expect(isAbortError(await promise)).toBe(true);
    expect(onBytes).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), true);
  });

  describe('stall timeout', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    const flushMicrotasks = async () => {
      for (let i = 0; i < 10; i++) {
        await Promise.resolve();
      }
    };
    /**
     * A fetch whose answer never comes, as on a connection that stalls without failing. Like the
     * browser's, it rejects with an `AbortError` once its signal aborts - unless `ignoreSignal`.
     */
    const hangingFetch = (ignoreSignal: boolean = false) => {
      const fetch = jest.fn(
        (_url: string, init?: { signal?: AbortSignal }) =>
          new Promise<never>((_, reject) => {
            if (ignoreSignal) {
              return;
            }
            init?.signal?.addEventListener('abort', () => {
              const error = new Error('aborted');
              error.name = 'AbortError';
              reject(error);
            });
          }),
      );
      (global as any).fetch = fetch;
      return fetch;
    };
    /** Tracks whether `promise` has settled, without waiting for it. */
    const outcomeOf = (promise: Promise<unknown>) => {
      const outcome: { settled: boolean; error?: any } = { settled: false };
      promise.then(
        () => (outcome.settled = true),
        error => {
          outcome.settled = true;
          outcome.error = error;
        },
      );
      return outcome;
    };

    it('rejects with a TimeoutError, and cancels the request, when no answer comes within the timeout', async () => {
      const fetch = hangingFetch();
      const outcome = outcomeOf(fetchWithProgress('slow.bin', undefined, undefined, 5000));
      jest.advanceTimersByTime(4999);
      await flushMicrotasks();
      expect(outcome.settled).toBe(false);

      jest.advanceTimersByTime(1);
      await flushMicrotasks();
      expect(outcome.settled).toBe(true);
      expect(outcome.error.name).toBe('TimeoutError');
      expect(outcome.error.message).toContain('slow.bin');
      expect(isTransientLoadError(outcome.error)).toBe(true);
      expect(isAbortError(outcome.error)).toBe(false);
      expect(fetch.mock.calls[0][1]!.signal!.aborted).toBe(true);
    });

    it('rejects when the body stops arriving, counting from the last bytes', async () => {
      const fetch = mockFetch({ 'a.bin': { data: 'abcdef', chunks: 3 } });
      // the first chunk arrives, then nothing
      const onBytes = jest.fn(() => fetch.hold());
      const outcome = outcomeOf(fetchWithProgress('a.bin', onBytes, undefined, 5000));
      jest.advanceTimersByTime(3000);
      await flushMicrotasks();
      expect(onBytes).toHaveBeenCalledTimes(1);

      // 4.9 s after the chunk: still waiting, although 7.9 s after the request
      jest.advanceTimersByTime(4900);
      await flushMicrotasks();
      expect(outcome.settled).toBe(false);

      jest.advanceTimersByTime(100);
      await flushMicrotasks();
      expect(outcome.error?.name).toBe('TimeoutError');
      expect(jest.getTimerCount()).toBe(0);
    });

    it('never times out a download that keeps delivering bytes, however long it takes', async () => {
      const fetch = mockFetch({ 'a.bin': { data: 'abcdef', chunks: 3 } });
      fetch.hold();
      const onBytes = jest.fn((_loaded: number, _total: number | null, done: boolean) => {
        if (!done) {
          fetch.hold();
        }
      });
      const result = fetchWithProgress('a.bin', onBytes, undefined, 5000);
      const outcome = outcomeOf(result);
      // a chunk every 4 s, 16 s in all with the end of the stream
      for (let i = 0; i < 4; i++) {
        await flushMicrotasks();
        jest.advanceTimersByTime(4000);
        fetch.release();
        await flushMicrotasks();
      }
      expect(outcome.error).toBeUndefined();
      expect(new TextDecoder().decode(await result)).toBe('abcdef');
      expect(jest.getTimerCount()).toBe(0);
    });

    it('watches the body without a progress callback too', async () => {
      const fetch = mockFetch({ 'a.bin': { data: 'abcdef', chunks: 3 } });
      fetch.hold();
      const outcome = outcomeOf(fetchWithProgress('a.bin', undefined, undefined, 5000));
      await flushMicrotasks();
      jest.advanceTimersByTime(5000);
      await flushMicrotasks();
      expect(outcome.error?.name).toBe('TimeoutError');
    });

    it('waits DEFAULT_FETCH_STALL_TIMEOUT by default, and forever with a timeout of 0', async () => {
      hangingFetch();
      const byDefault = outcomeOf(fetchWithProgress('slow.bin'));
      const never = outcomeOf(fetchWithProgress('slow.bin', undefined, undefined, 0));
      jest.advanceTimersByTime(DEFAULT_FETCH_STALL_TIMEOUT - 1);
      await flushMicrotasks();
      expect(byDefault.settled).toBe(false);

      jest.advanceTimersByTime(1);
      await flushMicrotasks();
      expect(byDefault.error?.name).toBe('TimeoutError');
      jest.advanceTimersByTime(10 * DEFAULT_FETCH_STALL_TIMEOUT);
      await flushMicrotasks();
      expect(never.settled).toBe(false);
    });

    it.each([
      ['a fetch that stops on its signal', false],
      ['a fetch that ignores its signal', true],
    ])('still rejects with an AbortError when the caller aborts a waiting download (%s)', async (_name, ignore) => {
      const fetch = hangingFetch(ignore);
      const controller = new AbortController();
      const outcome = outcomeOf(fetchWithProgress('slow.bin', undefined, controller.signal, 5000));
      jest.advanceTimersByTime(1000);
      controller.abort();
      await flushMicrotasks();
      expect(isAbortError(outcome.error)).toBe(true);
      expect(fetch.mock.calls[0][1]!.signal!.aborted).toBe(true);
      expect(jest.getTimerCount()).toBe(0);
    });

    it('rejects with the TimeoutError although the fetch ignores the signal that cancels it', async () => {
      hangingFetch(true);
      const outcome = outcomeOf(fetchWithProgress('slow.bin', undefined, undefined, 5000));
      jest.advanceTimersByTime(5000);
      await flushMicrotasks();
      expect(outcome.error?.name).toBe('TimeoutError');
    });

    it('leaves no timer behind after a download that completes or is refused', async () => {
      mockFetch({ 'a.txt': 'hello' });
      await fetchWithProgress('a.txt', undefined, undefined, 5000);
      await fetchWithProgress('missing.txt', undefined, undefined, 5000).catch(() => {});
      expect(jest.getTimerCount()).toBe(0);
    });

    it('gives a download another full wait when the page was suspended meanwhile (the timer fires late)', async () => {
      const fetch = mockFetch({ 'a.bin': { data: 'abcdef', chunks: 3 } });
      // the first chunk arrives, the rest waits
      const onBytes = jest.fn().mockImplementationOnce(() => fetch.hold());
      const result = fetchWithProgress('a.bin', onBytes, undefined, 5000);
      const outcome = outcomeOf(result);
      await flushMicrotasks();
      expect(onBytes).toHaveBeenCalledTimes(1);

      // a phone in the player's pocket for a minute: no timer runs, then the overdue one fires at once
      jest.setSystemTime(Date.now() + 60000);
      jest.advanceTimersByTime(5000);
      await flushMicrotasks();
      expect(outcome.settled).toBe(false);

      // the rest of the body was waiting: the download completes
      fetch.release();
      await flushMicrotasks();
      expect(new TextDecoder().decode(await result)).toBe('abcdef');
    });

    it('gives a download up after that second wait if still nothing arrives', async () => {
      hangingFetch();
      const outcome = outcomeOf(fetchWithProgress('slow.bin', undefined, undefined, 5000));
      jest.setSystemTime(Date.now() + 60000);
      jest.advanceTimersByTime(5000);
      await flushMicrotasks();
      expect(outcome.settled).toBe(false);

      jest.advanceTimersByTime(5000);
      await flushMicrotasks();
      expect(outcome.error?.name).toBe('TimeoutError');
    });

    describe('a response whose body cannot be read as a stream', () => {
      /** Answers at once, then delivers its body through `arrayBuffer()` only, when `finish()` is called. */
      const unstreamedFetch = () => {
        let finish!: () => void;
        const fetch = jest.fn(async (_url: string, _init?: { signal?: AbortSignal }) => ({
          ok: true,
          status: 200,
          statusText: 'OK',
          arrayBuffer: () => new Promise<ArrayBuffer>(resolve => (finish = () => resolve(new ArrayBuffer(4)))),
        }));
        (global as any).fetch = fetch;
        return { fetch, finish: () => finish() };
      };

      it('does not time the body out, however long it takes', async () => {
        const { finish } = unstreamedFetch();
        const result = fetchWithProgress('a.bin', undefined, undefined, 5000);
        const outcome = outcomeOf(result);
        await flushMicrotasks();
        jest.advanceTimersByTime(60000);
        await flushMicrotasks();
        expect(outcome.settled).toBe(false);
        expect(jest.getTimerCount()).toBe(0);

        finish();
        expect((await result).byteLength).toBe(4);
      });

      it("still cancels the request with the caller's signal while the body downloads", async () => {
        const { fetch, finish } = unstreamedFetch();
        const controller = new AbortController();
        const outcome = outcomeOf(fetchWithProgress('a.bin', undefined, controller.signal, 5000));
        await flushMicrotasks();
        controller.abort();
        expect(fetch.mock.calls[0][1]!.signal!.aborted).toBe(true);

        finish();
        await flushMicrotasks();
        expect(isAbortError(outcome.error)).toBe(true);
      });
    });
  });
});

describe('imageBlob', () => {
  it('types the blob by the extension in the url, ignoring a query or hash', () => {
    const data = new ArrayBuffer(4);
    expect(imageBlob(data, 'img/logo.svg').type).toBe('image/svg+xml');
    expect(imageBlob(data, 'img/logo.SVG?v=2#x').type).toBe('image/svg+xml');
    expect(imageBlob(data, 'img/photo.jpg').type).toBe('image/jpeg');
    expect(imageBlob(data, 'img/sky.hdr').type).toBe('');
    expect(imageBlob(data, 'img/no-extension').type).toBe('');
    expect(imageBlob(data, 'img/logo.svg').size).toBe(4);
  });
});
