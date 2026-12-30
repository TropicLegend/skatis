import { describe, expect, it, vi } from 'vitest';
import { ResultCache } from '../src/lib/result-cache.js';

const HOUR = 3_600_000;
const text = (value: string) => vi.fn(() => Promise.resolve(Buffer.from(value)));

describe('ResultCache', () => {
  it('calculates once per version', async () => {
    const cache = new ResultCache({ maxBytes: 100, maxAgeMs: HOUR });
    const first = text('one');
    const second = text('two');

    expect((await cache.get('A', '1', first)).toString()).toBe('one');
    expect((await cache.get('A', '1', second)).toString()).toBe('one');
    expect(second).not.toHaveBeenCalled();
    expect((await cache.get('A', '2', second)).toString()).toBe('two');
  });

  it('shares a running calculation, but not with a newer version', async () => {
    const cache = new ResultCache({ maxBytes: 100, maxAgeMs: HOUR });
    const old = text('old');
    const current = text('new');

    const results = await Promise.all([
      cache.get('A', '1', old),
      cache.get('A', '1', old),
      cache.get('A', '2', current),
    ]);

    expect(results.map(String)).toEqual(['old', 'old', 'new']);
    expect(old).toHaveBeenCalledTimes(1);
  });

  it('does not remember an error', async () => {
    const cache = new ResultCache({ maxBytes: 100, maxAgeMs: HOUR });

    await expect(cache.get('A', '1', () => Promise.reject(new Error('no')))).rejects.toThrow('no');
    expect((await cache.get('A', '1', text('yes'))).toString()).toBe('yes');
  });

  it('drops what was not used the longest when the space is used up', async () => {
    const cache = new ResultCache({ maxBytes: 10, maxAgeMs: HOUR });
    await cache.get('A', '1', text('aaaaa'));
    await cache.get('B', '1', text('bbbbb'));
    await cache.get('A', '1', text('-'));
    await cache.get('C', '1', text('ccccc'));

    const again = text('b');
    await cache.get('A', '1', again);
    expect(again).not.toHaveBeenCalled();
    await cache.get('B', '1', again);
    expect(again).toHaveBeenCalledTimes(1);
  });

  it('calculates again after the maximum age, and every time without space', async () => {
    const calculate = text('x');
    const expired = new ResultCache({ maxBytes: 10, maxAgeMs: 0 });
    await expired.get('A', '1', calculate);
    await expired.get('A', '1', calculate);
    expect(calculate).toHaveBeenCalledTimes(2);

    const none = new ResultCache({ maxBytes: 0, maxAgeMs: HOUR });
    await none.get('A', '1', calculate);
    await none.get('A', '1', calculate);
    expect(calculate).toHaveBeenCalledTimes(4);
  });
});
