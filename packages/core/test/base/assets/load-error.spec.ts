import { HttpStatusError, isTransientLoadError } from '../../../src';

describe('isTransientLoadError', () => {
  it.each([
    'Failed to fetch', // Chrome
    'network error', // Chrome, a body stream breaking off
    'Load failed', // Safari
    'The network connection was lost.', // Safari
    'NetworkError when attempting to fetch resource.', // Firefox
    'Error in body stream', // Firefox
    'fetch failed', // Node
  ])('takes a TypeError "%s" for a network failure', message => {
    expect(isTransientLoadError(new TypeError(message))).toBe(true);
  });

  it('takes a NetworkError or TimeoutError DOMException for a network failure', () => {
    expect(isTransientLoadError(new DOMException('offline', 'NetworkError'))).toBe(true);
    expect(isTransientLoadError(new DOMException('took too long', 'TimeoutError'))).toBe(true);
  });

  it('takes HTTP statuses worth asking again for, not the others', () => {
    for (const status of [408, 429, 500, 502, 503, 504]) {
      expect(isTransientLoadError(new HttpStatusError('a', status, ''))).toBe(true);
    }
    for (const status of [400, 401, 403, 404, 410]) {
      expect(isTransientLoadError(new HttpStatusError('a', status, ''))).toBe(false);
    }
  });

  it('looks through the cause chain', () => {
    const wrapping = (cause: unknown) => Object.assign(new Error('chunk failed'), { cause });
    expect(isTransientLoadError(wrapping(new TypeError('Failed to fetch')))).toBe(true);
    expect(isTransientLoadError(wrapping(wrapping(new HttpStatusError('a', 503, ''))))).toBe(true);
    expect(isTransientLoadError(wrapping(new Error('bad')))).toBe(false);
  });

  it('does not take aborts, parse errors or programming errors for network failures', () => {
    const abort = new Error('aborted');
    abort.name = 'AbortError';
    expect(isTransientLoadError(abort)).toBe(false);
    expect(isTransientLoadError(new SyntaxError('Unexpected token < in JSON'))).toBe(false);
    expect(isTransientLoadError(new TypeError("Cannot read properties of undefined (reading 'x')"))).toBe(false);
    expect(isTransientLoadError(new Error('Failed to fetch'))).toBe(false);
    expect(isTransientLoadError(undefined)).toBe(false);
    expect(isTransientLoadError('Failed to fetch')).toBe(false);
  });

  it.each([
    'x.onNetworkError is not a function',
    "Cannot read properties of undefined (reading 'networkError')",
    "Cannot set properties of null (setting 'fetchFailed')",
    'chunk.onLoadFailed is not a function: load failed',
  ])('does not take the programming error "%s", which only mentions a network failure, for one', message => {
    expect(isTransientLoadError(new TypeError(message))).toBe(false);
  });

  it('takes a failed dynamic import in Chrome for a network failure', () => {
    const error = new TypeError('Failed to fetch dynamically imported module: https://example.com/chunk.js');
    expect(isTransientLoadError(error)).toBe(true);
  });
});
