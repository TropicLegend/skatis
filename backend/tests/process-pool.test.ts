import { afterEach, describe, expect, it } from 'vitest';
import { ProcessPool, type ProcessPoolOptions } from '../src/lib/process-pool.js';

let pool: ProcessPool;

function createPool(options: Partial<ProcessPoolOptions> = {}): ProcessPool {
  pool = new ProcessPool({
    script: new URL('./fixtures/pool-worker.mjs', import.meta.url),
    size: 2,
    memoryMb: 64,
    timeoutMs: 10_000,
    cooldownMs: 60_000,
    maxQueuedPerKey: 10,
    maxQueued: 20,
    ...options,
  });
  return pool;
}

afterEach(() => pool.close());

describe('ProcessPool', () => {
  it('returns the bytes and the errors of a worker', async () => {
    createPool();

    expect((await pool.run('A', { value: 'grün' })).toString()).toBe('grün');
    await expect(pool.run('A', { act: 'fail' })).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
    // A job that failed in an orderly way does not block its key.
    expect((await pool.run('A', { value: 2 })).toString()).toBe('2');
  });

  it('runs one job per key, so other keys pass a long queue', async () => {
    createPool();
    const order: string[] = [];
    const run = (key: string, ms: number) =>
      pool.run(key, { ms }).then(() => order.push(key));

    await Promise.all([run('big', 300), run('big', 300), run('big', 300), run('small', 0)]);

    expect(order).toEqual(['small', 'big', 'big', 'big']);
  });

  it('survives a job that runs out of memory and refuses its key for a while', async () => {
    createPool({ size: 1 });

    await expect(pool.run('A', { act: 'oom' })).rejects.toMatchObject({ status: 503 });
    await expect(pool.run('A', { value: 1 })).rejects.toMatchObject({ status: 503 });
    expect((await pool.run('B', { value: 1 })).toString()).toBe('1');
  }, 20_000);

  it('ends a job that takes too long and accepts its key after the cooldown', async () => {
    createPool({ size: 1, timeoutMs: 1_000, cooldownMs: 50 });
    const stuck = pool.run('A', { act: 'spin' });
    const waiting = pool.run('B', { value: 1 });

    await expect(stuck).rejects.toMatchObject({ status: 503 });
    expect((await waiting).toString()).toBe('1');
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect((await pool.run('A', { value: 2 })).toString()).toBe('2');
  });

  it('limits how many jobs wait', async () => {
    createPool({ size: 1, maxQueuedPerKey: 1, maxQueued: 2 });
    const accepted = [
      pool.run('A', { ms: 200 }),
      pool.run('A', { ms: 0 }),
      pool.run('B', { ms: 0 }),
    ];

    await expect(pool.run('C', {})).rejects.toMatchObject({ status: 503 });
    await Promise.all(accepted);

    const again = [pool.run('A', { ms: 200 }), pool.run('A', { ms: 0 })];
    await expect(pool.run('A', {})).rejects.toMatchObject({ status: 429 });
    await Promise.all(again);
  });

  it('refuses everything once it is closed', async () => {
    createPool({ size: 1 });
    const pending = Promise.allSettled([pool.run('A', { ms: 5_000 }), pool.run('B', {})]);
    pool.close();

    expect(await pending).toMatchObject([
      { status: 'rejected', reason: { status: 503 } },
      { status: 'rejected', reason: { status: 503 } },
    ]);
    await expect(pool.run('A', {})).rejects.toMatchObject({ status: 503 });
  });
});
