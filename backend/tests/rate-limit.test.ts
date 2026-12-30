import { describe, expect, it } from 'vitest';
import { HttpError } from '../src/lib/http-error.js';
import { attemptLimiter } from '../src/middleware/rate-limit.js';

describe('attemptLimiter', () => {
  it('lets attempts through until the limit of failed ones is reached', () => {
    const limiter = attemptLimiter(3, 60_000);

    limiter.begin('K7M2P4QX');
    limiter.begin('K7M2P4QX');
    limiter.begin('K7M2P4QX');

    try {
      limiter.begin('K7M2P4QX');
      throw new Error('Expected the fourth attempt to be refused');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).status).toBe(429);
      expect((error as HttpError).details).toEqual({ retryAfterSeconds: 60 });
    }
  });

  it('does not count an attempt that turned out to be right', () => {
    const limiter = attemptLimiter(2, 60_000);

    for (let login = 0; login < 20; login += 1) {
      limiter.begin('K7M2P4QX').release();
    }

    expect(() => limiter.begin('K7M2P4QX')).not.toThrow();
  });

  it('gives an attempt back only once', () => {
    const limiter = attemptLimiter(2, 60_000);
    const first = limiter.begin('K7M2P4QX');
    limiter.begin('K7M2P4QX');

    first.release();
    first.release();

    expect(() => limiter.begin('K7M2P4QX')).not.toThrow();
    expect(() => limiter.begin('K7M2P4QX')).toThrow(HttpError);
  });

  it('counts every key separately', () => {
    const limiter = attemptLimiter(1, 60_000);

    limiter.begin('K7M2P4QX');

    expect(() => limiter.begin('K7M2P4QX')).toThrow(HttpError);
    expect(() => limiter.begin('Z9YXWVTS')).not.toThrow();
  });

  it('starts over once the window has passed', () => {
    const limiter = attemptLimiter(1, 1_000);
    const start = 1_000_000;

    limiter.begin('K7M2P4QX', start);

    expect(() => limiter.begin('K7M2P4QX', start + 999)).toThrow(HttpError);
    expect(() => limiter.begin('K7M2P4QX', start + 1_000)).not.toThrow();
  });

  it('does not limit at all when it is disabled', () => {
    const limiter = attemptLimiter(0, 60_000);

    for (let attempt = 0; attempt < 50; attempt += 1) {
      expect(() => limiter.begin('K7M2P4QX')).not.toThrow();
    }
  });
});
