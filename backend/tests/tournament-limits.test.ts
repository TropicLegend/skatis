import { beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../src/config/env.js';
import { todayIso } from '../src/lib/dates.js';
import { createList } from '../src/modules/lists/list.service.js';
import { createPlayer } from '../src/modules/players/player.service.js';
import { createUnknownList } from '../src/modules/unknown-lists/unknown-list.service.js';

/** How many rows the tournament holds already; creating one is a marker error. */
const db = vi.hoisted(() => ({ count: 0 }));

vi.mock('../src/lib/prisma.js', () => {
  const table = {
    count: () => Promise.resolve(db.count),
    findFirst: () => Promise.resolve(null),
    findUnique: () => Promise.resolve(null),
    create: () => Promise.reject(new Error('created')),
  };
  return {
    prisma: {
      gameList: table,
      player: {
        ...table,
        // The unknown list looks its player up, a new player must not exist yet.
        findUnique: ({ where }: { where: { tournamentId_name: { name: string } } }) =>
          Promise.resolve(where.tournamentId_name.name === 'Anna' ? { id: 'anna' } : null),
      },
      unknownListEntry: table,
    },
  };
});

vi.mock('../src/modules/tournaments/tournament.service.js', () => ({
  getTournamentRow: (id: string) =>
    Promise.resolve({
      id,
      name: 'Test',
      matchdays: [1, 2, 3, 4, 5, 6, 7],
      matchdayWindows: null,
      unknownListsEnabled: true,
    }),
}));

const ID = 'K7M2P4QX';

describe('how much a tournament may hold', () => {
  beforeEach(() => {
    db.count = 0;
  });

  it.each([
    [
      'players',
      env.MAX_PLAYERS_PER_TOURNAMENT,
      () => createPlayer(ID, { name: 'Bert' }, 'ADMIN'),
    ],
    [
      'lists',
      env.MAX_LISTS_PER_TOURNAMENT,
      () =>
        createList(
          ID,
          { matchday: todayIso(), series: 1, table: 1, tableLabel: 'A' },
          'ADMIN',
        ),
    ],
    [
      'unknown lists',
      env.MAX_UNKNOWN_LISTS_PER_TOURNAMENT,
      () =>
        createUnknownList(
          ID,
          { playerName: 'Anna', matchday: '2026-09-16', points: 1, games: 1, note: null },
          'ADMIN',
        ),
    ],
  ])('limits its %s', async (what, max, create) => {
    db.count = max - 1;
    await expect(create()).rejects.toThrow('created');

    db.count = max;
    await expect(create()).rejects.toMatchObject({
      status: 409,
      message: `A tournament holds at most ${max} ${what}`,
    });
  });
});
