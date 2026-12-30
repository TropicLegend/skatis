import type { Tournament } from '@prisma/client';
import { env } from '../../config/env.js';
import { parseIsoDate } from '../../lib/dates.js';
import { conflict, notFound } from '../../lib/http-error.js';
import { prisma } from '../../lib/prisma.js';
import { assertRoomInTournament } from '../../lib/tournament-limits.js';
import type { TournamentRole } from '../../lib/tokens.js';
import { recordAudit, type AuditDetailObject } from '../audit/audit-log.js';
import { findPlayerOrThrow } from '../players/player.service.js';
import { getTournamentRow } from '../tournaments/tournament.service.js';
import {
  toUnknownListEntryDto,
  unknownListEntrySelect,
  type UnknownListEntryDto,
} from './unknown-list.mapper.js';
import type { UnknownListEntryInput } from './unknown-list.schemas.js';

/** Entries can only be changed while the admin has the feature switched on. */
async function enabledTournament(tournamentId: string): Promise<Tournament> {
  const tournament = await getTournamentRow(tournamentId);
  if (!tournament.unknownListsEnabled) {
    throw conflict('„Unbekannte Listen“ ist in den Turniereinstellungen nicht aktiviert');
  }
  return tournament;
}

async function findEntryOrThrow(tournamentId: string, id: string): Promise<UnknownListEntryDto> {
  const entry = await prisma.unknownListEntry.findFirst({
    where: { id, tournamentId },
    select: unknownListEntrySelect,
  });
  if (!entry) throw notFound('This entry does not exist in the tournament');
  return toUnknownListEntryDto(entry);
}

function auditDetails(entry: UnknownListEntryDto): AuditDetailObject {
  return {
    name: entry.playerName,
    matchday: entry.matchday,
    points: entry.points,
    games: entry.games,
    note: entry.note,
  };
}

/** All entries, newest day first – empty while the feature is off. */
export async function listUnknownLists(tournamentId: string): Promise<UnknownListEntryDto[]> {
  const tournament = await getTournamentRow(tournamentId);
  if (!tournament.unknownListsEnabled) return [];

  const entries = await prisma.unknownListEntry.findMany({
    where: { tournamentId: tournament.id },
    select: unknownListEntrySelect,
    orderBy: [{ matchday: 'desc' }, { createdAt: 'desc' }],
  });
  return entries.map(toUnknownListEntryDto);
}

export async function createUnknownList(
  tournamentId: string,
  input: UnknownListEntryInput,
  role: TournamentRole,
): Promise<UnknownListEntryDto> {
  const tournament = await enabledTournament(tournamentId);
  const player = await findPlayerOrThrow(tournament.id, input.playerName);

  assertRoomInTournament(
    'unknown lists',
    await prisma.unknownListEntry.count({ where: { tournamentId: tournament.id } }),
    env.MAX_UNKNOWN_LISTS_PER_TOURNAMENT,
  );

  const created = toUnknownListEntryDto(
    await prisma.unknownListEntry.create({
      data: {
        tournamentId: tournament.id,
        playerId: player.id,
        matchday: parseIsoDate(input.matchday),
        points: input.points,
        games: input.games,
        note: input.note,
      },
      select: unknownListEntrySelect,
    }),
  );

  await recordAudit({
    tournamentId: tournament.id,
    role,
    action: 'list.unknown_created',
    details: auditDetails(created),
  });
  return created;
}

export async function updateUnknownList(
  tournamentId: string,
  entryId: string,
  input: UnknownListEntryInput,
  role: TournamentRole,
): Promise<UnknownListEntryDto> {
  const tournament = await enabledTournament(tournamentId);
  const before = await findEntryOrThrow(tournament.id, entryId);
  const player = await findPlayerOrThrow(tournament.id, input.playerName);

  const updated = toUnknownListEntryDto(
    await prisma.unknownListEntry.update({
      where: { id: before.id },
      data: {
        playerId: player.id,
        matchday: parseIsoDate(input.matchday),
        points: input.points,
        games: input.games,
        note: input.note,
      },
      select: unknownListEntrySelect,
    }),
  );

  await recordAudit({
    tournamentId: tournament.id,
    role,
    action: 'list.unknown_updated',
    details: { before: auditDetails(before), after: auditDetails(updated) },
  });
  return updated;
}

export async function deleteUnknownList(
  tournamentId: string,
  entryId: string,
  role: TournamentRole,
): Promise<void> {
  const tournament = await enabledTournament(tournamentId);
  const entry = await findEntryOrThrow(tournament.id, entryId);
  await prisma.unknownListEntry.delete({ where: { id: entry.id } });

  await recordAudit({
    tournamentId: tournament.id,
    role,
    action: 'list.unknown_deleted',
    details: auditDetails(entry),
  });
}
