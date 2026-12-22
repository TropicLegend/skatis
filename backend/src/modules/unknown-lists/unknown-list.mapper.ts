import type { Prisma } from '@prisma/client';
import { toIsoDate } from '../../lib/dates.js';

export const unknownListEntrySelect = {
  id: true,
  matchday: true,
  points: true,
  games: true,
  note: true,
  player: { select: { name: true } },
} satisfies Prisma.UnknownListEntrySelect;

type UnknownListEntryRow = Prisma.UnknownListEntryGetPayload<{
  select: typeof unknownListEntrySelect;
}>;

/** One credited result – always of exactly one player. */
export interface UnknownListEntryDto {
  id: string;
  playerName: string;
  matchday: string;
  points: number;
  games: number;
  note: string | null;
}

export function toUnknownListEntryDto(entry: UnknownListEntryRow): UnknownListEntryDto {
  return {
    id: entry.id,
    playerName: entry.player.name,
    matchday: toIsoDate(entry.matchday),
    points: entry.points,
    games: entry.games,
    note: entry.note,
  };
}
