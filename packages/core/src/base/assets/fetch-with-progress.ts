import { abortError, throwIfAborted } from './load-progress';
import { HttpStatusError } from './load-error';

/**
 * How long, in milliseconds, `fetchWithProgress` waits for the next sign of life of a download -
 * its response, then each further piece of its body - before giving it up as stalled.
 */
export const DEFAULT_FETCH_STALL_TIMEOUT = 30000;

/**
 * How much later than asked, in milliseconds, the stall timer may fire and still be believed. A
 * timer this overdue did not measure silence on the connection but a page that was not running.
 */
const OVERDUE_TIMER_MS = 2000;

/**
 * Fetches `url` fully, reporting how many bytes have arrived. The size comes from
 * `Content-Length`; a server that hides it (compressed or cross-origin responses often do) leaves
 * `total` at `null` until the download is complete.
 *
 * A connection that stalls without failing (a phone leaving coverage) never settles a `fetch`.
 * So when nothing arrives for `stallTimeout` - no response, or no further bytes of its body - the
 * request is cancelled and the load rejects with a `TimeoutError`, which `isTransientLoadError`
 * takes for a failure worth retrying. A slow download that keeps delivering is never cut off,
 * however long it takes. A body that can't be read as a stream is not watched: only the wait for
 * its response is. Time the page spent suspended (a phone in a pocket) is not counted as silence.
 * @param stallTimeout - Milliseconds without a response or new bytes after which the download is
 * given up; `0` waits forever. `DEFAULT_FETCH_STALL_TIMEOUT` when omitted
 * @throws an `AbortError` when `signal` aborts, an {@link HttpStatusError} on a non-2xx response, a
 * `TimeoutError` when the download stalls; a connection failure rejects as `fetch` does (a
 * `TypeError`, see `isTransientLoadError`)
 */
export async function fetchWithProgress(
  url: string,
  onBytes?: (loaded: number, total: number | null, done: boolean) => void,
  signal?: AbortSignal,
  stallTimeout: number = DEFAULT_FETCH_STALL_TIMEOUT,
): Promise<ArrayBuffer> {
  throwIfAborted(signal);
  const stall = stallTimeout > 0 ? watchForStall(url, stallTimeout, signal) : null;
  const fetchSignal = stall ? stall.signal : signal;
  // the caller's abort, then a stall (which cancels the request too), then the step's own failure
  const failure = (e: unknown) => (signal?.aborted ? abortError() : (stall?.error ?? e));
  try {
    let response: Response;
    try {
      const request = fetchSignal ? fetch(url, { signal: fetchSignal }) : fetch(url);
      response = await (stall ? stall.race(request) : request);
    } catch (e) {
      throw failure(e);
    }
    if (!response.ok) {
      throw new HttpStatusError(url, response.status, response.statusText);
    }
    const reader =
      (onBytes || stall) && response.body && typeof response.body.getReader === 'function'
        ? response.body.getReader()
        : null;
    if (!reader) {
      // nothing tells a slow body from a stalled one here; the caller's abort still cancels it
      stall?.rest();
      const buffer = await response.arrayBuffer();
      throwIfAborted(signal);
      onBytes?.(buffer.byteLength, buffer.byteLength, true);
      return buffer;
    }
    const header = response.headers?.get('Content-Length');
    // a compressed response reports its compressed size while the stream yields decoded bytes
    const total = header && !response.headers.get('Content-Encoding') ? +header || null : null;
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    while (true) {
      // the response, or the last piece, just arrived: the wait starts over
      stall?.restart();
      let part: { done: boolean; value?: Uint8Array };
      try {
        part = await (stall ? stall.race(reader.read()) : reader.read());
      } catch (e) {
        // also when the read itself is still pending: the step lost to a stall or an abort
        reader.cancel().catch(() => {});
        throw failure(e);
      }
      if (signal?.aborted) {
        reader.cancel().catch(() => {});
        throw abortError();
      }
      if (part.done) {
        break;
      }
      chunks.push(part.value!);
      loaded += part.value!.byteLength;
      onBytes?.(loaded, total !== null && total >= loaded ? total : null, false);
    }
    const result = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      result.set(chunk, offset);
      offset += chunk.byteLength;
    }
    onBytes?.(loaded, loaded, true);
    return result.buffer;
  } finally {
    stall?.stop();
  }
}

/**
 * Gives a download up once nothing has arrived for `ms`: aborts `signal` (the one the request is
 * made with, also aborted with `source`, the caller's) and rejects the step being raced with a
 * `TimeoutError`, kept in `error`. `restart()` starts the wait over, `rest()` ends it while the
 * request goes on, `stop()` ends the watch.
 */
function watchForStall(url: string, ms: number, source: AbortSignal | undefined) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let rejectStep: ((error: Error) => void) | null = null;
  const onSourceAbort = () => {
    rejectStep?.(abortError());
    controller.abort();
  };
  source?.addEventListener('abort', onSourceAbort);
  const clear = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const watch = {
    signal: controller.signal,
    /** The `TimeoutError` of the stall, `null` until the download stalled. */
    error: null as Error | null,
    restart(): void {
      clear();
      const since = Date.now();
      timer = setTimeout(() => {
        timer = null;
        if (Date.now() - since > ms + OVERDUE_TIMER_MS) {
          // the timer is overdue: the page was suspended (a phone in a pocket, a laptop asleep),
          // and what arrived meanwhile may be waiting to be read. Wait once more before judging.
          watch.restart();
          return;
        }
        watch.error = stallError(url, ms);
        // the step first: a fetch honoring the signal would otherwise reject it with its own AbortError
        rejectStep?.(watch.error);
        controller.abort();
      }, ms);
    },
    /** Settles like `step`, or rejects as soon as the download stalls - also when `step` ignores the signal. */
    race<T>(step: Promise<T>): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        rejectStep = reject;
        step.then(resolve, reject);
      });
    },
    /** Stops waiting for a stall; `signal` goes on following `source`. */
    rest(): void {
      clear();
      rejectStep = null;
    },
    stop(): void {
      watch.rest();
      source?.removeEventListener('abort', onSourceAbort);
    },
  };
  watch.restart();
  return watch;
}

function stallError(url: string, ms: number): Error {
  const message = `Failed to load "${url}": nothing received for ${ms} ms`;
  if (typeof DOMException !== 'undefined') {
    return new DOMException(message, 'TimeoutError');
  }
  const error = new Error(message);
  error.name = 'TimeoutError';
  return error;
}

const IMAGE_MIME_TYPES: Record<string, string> = {
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
  bmp: 'image/bmp',
};

/**
 * Wraps a fetched image file in a `Blob` typed by the extension in `url`. A browser recognizes
 * most image formats by their content, but decodes an SVG only when told that it is one.
 */
export function imageBlob(data: ArrayBuffer, url: string): Blob {
  const extension = /\.([a-z0-9]+)(?:[?#]|$)/i.exec(url)?.[1].toLowerCase();
  const type = extension ? IMAGE_MIME_TYPES[extension] : undefined;
  return new Blob([data], type ? { type } : undefined);
}
