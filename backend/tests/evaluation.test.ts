import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { conflict } from '../src/lib/http-error.js';
import { changeTournament } from '../src/lib/tournament-change.js';
import { evaluate } from '../src/modules/tournaments/evaluation.js';

const state = vi.hoisted(() => ({ revision: 0, runs: 0 }));

vi.mock('../src/lib/prisma.js', () => ({
  prisma: {
    $executeRaw: () => Promise.resolve((state.revision += 1)),
    tournament: {
      findUnique: () =>
        Promise.resolve({
          revision: state.revision,
          // 2026-12-30 is a Wednesday.
          matchdayWindows: { '3': { from: '18:00', to: '22:00' } },
        }),
    },
  },
}));

vi.mock('../src/lib/process-pool.js', () => ({
  ProcessPool: class {
    run = () => Promise.resolve(Buffer.from(String((state.runs += 1))));
    close = () => undefined;
  },
}));

const standings = (tournamentId: string) =>
  evaluate({ kind: 'standings', tournamentId, options: {} }).then(String);

describe('evaluate', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 30, 21, 50) });
    state.runs = 0;
  });
  afterEach(() => vi.useRealTimers());

  it('calculates again after a change, but not after a refused one', async () => {
    expect(await standings('A')).toBe('1');
    expect(await standings('A')).toBe('1');

    await expect(changeTournament('A', () => Promise.reject(conflict('no')))).rejects.toThrow();
    expect(await standings('A')).toBe('1');

    await changeTournament('A', () => Promise.resolve());
    expect(await standings('A')).toBe('2');

    // Nobody knows what a change wrote that broke off.
    await expect(changeTournament('A', () => Promise.reject(new Error('?')))).rejects.toThrow('?');
    expect(await standings('A')).toBe('3');
  });

  it('calculates again when the matchday is over, because open lists count then', async () => {
    expect(await standings('B')).toBe('1');
    vi.setSystemTime(new Date(2026, 11, 30, 21, 59));
    expect(await standings('B')).toBe('1');
    vi.setSystemTime(new Date(2026, 11, 30, 22, 0));
    expect(await standings('B')).toBe('2');
  });
});
