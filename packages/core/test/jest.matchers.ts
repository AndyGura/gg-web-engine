// custom matchers shared by every spec (jest `setupFilesAfterEnv`)
expect.extend({
  toBeAround(actual: number, expected: number, precision = 2) {
    const pass = Math.abs(expected - actual) < Math.pow(10, -precision) / 2;
    if (pass) {
      return {
        message: () => `expected ${actual} not to be around ${expected}`,
        pass: true,
      };
    } else {
      return {
        message: () => `expected ${actual} to be around ${expected}`,
        pass: false,
      };
    }
  },
});

declare global {
  namespace jest {
    // @ts-ignore
    interface Expect<R> {
      toBeAround(expected: number, precision?: number): R;
    }
    interface Matchers<R> {
      toBeAround(expected: number, precision?: number): R;
    }
  }
}

export {};
