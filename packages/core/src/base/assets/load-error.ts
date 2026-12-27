/**
 * What {@link fetchWithProgress} rejects with on a non-2xx response: the url and the status, so a
 * caller can tell a missing file (404) from a server or connection that is down for now (503, a
 * service worker's 504 while offline) - see {@link isTransientLoadError}.
 */
export class HttpStatusError extends Error {
  /** Always `'HttpStatusError'`, so the error can be told apart without `instanceof`. */
  override readonly name = 'HttpStatusError';

  /**
   * @param url - The URL that was requested.
   * @param status - The response's HTTP status code (404, 503, ...).
   * @param statusText - The response's status text as the server sent it; empty over HTTP/2.
   */
  constructor(
    public readonly url: string,
    public readonly status: number,
    public readonly statusText: string,
  ) {
    super(`Failed to load "${url}": ${status} ${statusText}`);
  }
}

/**
 * The messages browsers (and Node's fetch) give the `TypeError` a fetch, or a read of its body,
 * rejects with when the request never got an answer: Chrome "Failed to fetch" / "network error",
 * Safari "Load failed" / "The network connection was lost.", Firefox "NetworkError when attempting
 * to fetch resource." / "Error in body stream", Node "fetch failed". Matched at the start of the
 * message only: a programming error that merely mentions one of them (`x.onNetworkError is not a
 * function`) is a `TypeError` too, and must not be retried as a connection failure.
 */
const NETWORK_FAILURE_MESSAGE =
  /^(?:failed to fetch|load failed|network ?error|fetch failed|the network connection was lost|the internet connection appears to be offline|network request failed|error in body stream)/i;

/** HTTP statuses worth asking again for: timeout, rate limit, any server-side failure. */
function isTransientStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

/**
 * Whether `error` (or an error in its `cause` chain) is a load that failed for want of a working
 * connection or server rather than because of what was loaded - a failure that may pass, worth
 * retrying later, unlike a file that doesn't parse or a programming error:
 * - a `TypeError` whose message starts with one of the browsers' network failure messages (the
 *   fetch itself, or the body stream breaking off mid-download);
 * - an error named `NetworkError` (a `DOMException`) or `TimeoutError` (a download
 *   {@link fetchWithProgress} gave up as stalled, `AbortSignal.timeout`);
 * - an {@link HttpStatusError} with status 408, 429 or 5xx. Any other status (404, 403...) is not:
 *   asking again gets the same answer.
 *
 * An `AbortError` never counts: an aborted load was cancelled on purpose.
 */
export function isTransientLoadError(error: unknown): boolean {
  let current: any = error;
  for (let depth = 0; current && typeof current === 'object' && depth < 5; depth++) {
    const name = current.name;
    if (name === 'NetworkError' || name === 'TimeoutError') {
      return true;
    }
    if (name === 'TypeError' && typeof current.message === 'string' && NETWORK_FAILURE_MESSAGE.test(current.message)) {
      return true;
    }
    if (name === 'HttpStatusError' && typeof current.status === 'number') {
      return isTransientStatus(current.status);
    }
    current = current.cause;
  }
  return false;
}
