import type { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseIsoDate, todayIso } from '../src/lib/dates.js';
import { listLists } from '../src/modules/lists/list.service.js';

interface Row {
  id: string;
  status: 'OPEN' | 'SUBMITTED';
  matchday: Date;
  series: number;
  table: number;
}

const db = vi.hoisted(() => ({ rows: [] as unknown[] }));

/** The part of Prisma's `where` that the overview uses, evaluated in memory. */
function matches(row: Row, where: Prisma.GameListWhereInput): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (key === 'AND') return (value as Prisma.GameListWhereInput[]).every((w) => matches(row, w));
    if (key === 'OR') return (value as Prisma.GameListWhereInput[]).some((w) => matches(row, w));
    if (key === 'tournamentId') return true;
    const actual = row[key as keyof Row];
    if (value instanceof Date) return (actual as Date).getTime() === value.getTime();
    if (typeof value === 'object') {
      const { lt, gte } = value as { lt?: Date; gte?: Date };
      return (!lt || (actual as Date) < lt) && (!gte || (actual as Date) >= gte);
    }
    return actual === value;
  });
}

vi.mock('../src/lib/prisma.js', () => ({
  prisma: {
    gameList: {
      findMany: ({ where, orderBy, take, skip }: Prisma.GameListFindManyArgs) => {
        const keys = (orderBy as Record<string, string>[]).flatMap((entry) =>
          Object.entries(entry),
        );
        const found = (db.rows as Row[])
          .filter((row) => matches(row, where ?? {}))
          .sort((a, b) => {
            for (const [key, direction] of keys) {
              const [left, right] = [a[key as keyof Row], b[key as keyof Row]];
              const diff = left < right ? -1 : left > right ? 1 : 0;
              if (diff) return direction === 'desc' ? -diff : diff;
            }
            return 0;
          });
        return Promise.resolve(found.slice(skip, (skip ?? 0) + (take ?? found.length)));
      },
      count: ({ where }: Prisma.GameListCountArgs) =>
        Promise.resolve((db.rows as Row[]).filter((row) => matches(row, where ?? {})).length),
      groupBy: () => Promise.resolve([]),
    },
  },
}));

vi.mock('../src/modules/tournaments/tournament.service.js', () => ({
  getTournamentRow: (id: string) => Promise.resolve({ id, matchdays: [1], matchdayWindows: null }),
}));

function add(id: string, status: Row['status'], day: string, table: number) {
  const at = parseIsoDate(day);
  db.rows.push({
    id,
    status,
    matchday: at,
    series: 2,
    table,
    tableLabel: 'A',
    submittedAt: null,
    createdAt: at,
    updatedAt: at,
    lineup: [],
    games: [],
  });
}

async function ids(query: Partial<Parameters<typeof listLists>[1]> = {}) {
  const page = await listLists('T', { limit: 20, offset: 0, ...query }, 'ADMIN');
  return page.items.map((item) => item.id);
}

describe('order of the lists', () => {
  beforeEach(() => {
    db.rows.length = 0;
  });

  it('keeps a list nobody handed in at its table once the day is over', async () => {
    add('t4', 'OPEN', '2020-01-06', 4);
    for (const table of [3, 1, 2]) add(`t${table}`, 'SUBMITTED', '2020-01-06', table);

    expect(await ids()).toEqual(['t1', 't2', 't3', 't4']);
    expect(await ids({ counted: true, matchday: '2020-01-06' })).toEqual(['t1', 't2', 't3', 't4']);
    expect(await ids({ counted: false })).toEqual([]);
  });

  it('puts lists still being played first and pages across the boundary', async () => {
    add('today1', 'SUBMITTED', todayIso(), 1);
    add('today2', 'OPEN', todayIso(), 2);
    add('today3', 'OPEN', todayIso(), 3);
    add('old2', 'OPEN', '2020-01-06', 2);
    add('old1', 'SUBMITTED', '2020-01-06', 1);

    const all = ['today2', 'today3', 'today1', 'old1', 'old2'];
    expect(await ids()).toEqual(all);
    for (const limit of [1, 2, 3]) {
      const paged: string[] = [];
      for (let offset = 0; offset < all.length; offset += limit) {
        paged.push(...(await ids({ limit, offset })));
      }
      expect(paged).toEqual(all);
    }
  });
});
