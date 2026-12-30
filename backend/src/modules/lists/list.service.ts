import type { GameList, ListStatus, Prisma, Tournament } from '@prisma/client';
import { env } from '../../config/env.js';
import { conflict, notFound } from '../../lib/http-error.js';
import { parseIsoDate, todayIso, toIsoDate } from '../../lib/dates.js';
import { prisma } from '../../lib/prisma.js';
import { assertRoomInTournament } from '../../lib/tournament-limits.js';
import type { TournamentRole } from '../../lib/tokens.js';
import { recordAudit, type AuditDetails } from '../audit/audit-log.js';
import { getTournamentRow } from '../tournaments/tournament.service.js';
import { resolveTournamentPlayers } from '../players/player.service.js';
import {
  assertDayNotOver,
  assertExistingListAllowed,
  assertListDeletable,
  assertListEditable,
  assertMatchdayAllowed,
  countsForStanding,
  listLockReasons,
  matchdayWindowsOf,
  playingFromIso,
  takesSlot,
  type ListLockReason,
  type MatchdayWindows,
} from './list-access.js';
import type { CreateListInput, ListListsQuery, UpdateListInput } from './list.schemas.js';
import { toGameCreateData, toGameDto, toGameProperties, type GameDto } from './game.mapper.js';
import { assertDeclarerAllowed, assertLineupComplete } from './game-entry.js';
import { nextDealer, playingPlayers } from './game-rules.js';
import {
  accountProgression,
  scoreList,
  type AccountProgressionDto,
  type ListResultsDto,
} from './scoring.js';

/** A player of a list together with their seat in the lineup. */
export interface ListPlayerDto {
  name: string;
  /** Seating order – position 1 deals in round 1. */
  position: number;
}

export interface ListDto {
  id: string;
  tournamentId: string;
  matchday: string;
  /** "Serie" from the head of the sheet – which round of games this is. */
  series: number;
  /** "Tisch" from the head of the sheet – which table this sheet belongs to. */
  table: number;
  tableLabel: string;
  /** Only shown when multiple lists share the same day, series and table. */
  tableLabelVisible: boolean;
  /** The stored status – `OPEN` until somebody hands the list in. */
  status: ListStatus;
  /**
   * Whether the list counts for the tournament standing: it was handed in, or
   * its matchday is over. A list lives for a single day, so it becomes final by
   * itself – a list can therefore be `OPEN` and `counted` at the same time.
   */
  counted: boolean;
  submittedAt: string | null;
  /**
   * True when the requesting role may not change this list any more. A
   * submitted list is locked for members, and so is a list of another day;
   * an admin is never locked out.
   */
  locked: boolean;
  /** Why it is locked – empty while `locked` is false. */
  lockReasons: ListLockReason[];
  /** The lineup of the table in seating order. */
  players: ListPlayerDto[];
  gameCount: number;
  /** Sum of the Spielwerte of all games of the list. */
  totalGameValue: number;
  createdAt: string;
  updatedAt: string;
  /** Only present on the detail endpoint. */
  games?: GameDto[];
}

/** Who asks for a list – the lock depends on it. */
export interface ListViewContext {
  tournamentId: string;
  matchdays: readonly number[];
  /** Playing times per weekday, normalised – see `matchdayWindowsOf`. */
  windows: MatchdayWindows;
  role: TournamentRole;
}

/** Builds the view context for a tournament and the role that asked for it. */
export function listViewContext(
  tournament: { id: string; matchdays: number[]; matchdayWindows?: unknown },
  role: TournamentRole,
): ListViewContext {
  return {
    tournamentId: tournament.id,
    matchdays: tournament.matchdays,
    windows: matchdayWindowsOf(tournament.matchdayWindows),
    role,
  };
}

export const listWithGamesInclude = {
  games: { orderBy: { position: 'asc' } },
  lineup: { orderBy: { position: 'asc' }, include: { player: true } },
} satisfies Prisma.GameListInclude;

export type ListWithGames = Prisma.GameListGetPayload<{ include: typeof listWithGamesInclude }>;

/** The players of a list in seating order. */
export function lineupNames(list: ListWithGames): string[] {
  return list.lineup.map((entry) => entry.player.name);
}

/** The place of a list – what a log entry about it has to repeat. */
function listDetails(
  list: Pick<ListWithGames, 'id' | 'matchday' | 'series' | 'table' | 'tableLabel'>,
): AuditDetails {
  return {
    listId: list.id,
    matchday: toIsoDate(list.matchday),
    series: list.series,
    table: list.table,
    tableLabel: list.tableLabel,
  };
}

export function toListDto(
  list: ListWithGames,
  context: ListViewContext,
  withGames = false,
  tableLabelVisible = false,
): ListDto {
  const lockReasons = listLockReasons(list, context.matchdays, context.windows, context.role);

  const dto: ListDto = {
    id: list.id,
    tournamentId: context.tournamentId,
    matchday: toIsoDate(list.matchday),
    series: list.series,
    table: list.table,
    tableLabel: list.tableLabel,
    tableLabelVisible,
    status: list.status,
    counted: countsForStanding(list, context.windows),
    submittedAt: list.submittedAt ? list.submittedAt.toISOString() : null,
    locked: lockReasons.length > 0,
    lockReasons,
    players: list.lineup.map((entry) => ({
      name: entry.player.name,
      position: entry.position,
    })),
    gameCount: list.games.length,
    totalGameValue: list.games.reduce((sum, game) => sum + game.gameValue, 0),
    createdAt: list.createdAt.toISOString(),
    updatedAt: list.updatedAt.toISOString(),
  };

  if (withGames) {
    dto.games = list.games.map((game) => toGameDto(game, lineupNames(list)));
  }

  return dto;
}

function tableSlotKey(matchday: Date, series: number, table: number): string {
  return `${toIsoDate(matchday)}:${series}:${table}`;
}

async function tableLabelIsVisible(
  tournamentId: string,
  list: Pick<GameList, 'matchday' | 'series' | 'table'>,
): Promise<boolean> {
  const count = await prisma.gameList.count({
    where: {
      tournamentId,
      matchday: list.matchday,
      series: list.series,
      table: list.table,
    },
  });
  return count > 1;
}

async function toListDtoWithTableContext(
  list: ListWithGames,
  context: ListViewContext,
  withGames = false,
): Promise<ListDto> {
  return toListDto(list, context, withGames, await tableLabelIsVisible(context.tournamentId, list));
}

/** Loads a list by id, including its games. Throws 404 when it does not exist. */
export async function findListOrThrow(
  tournamentId: string,
  listId: string,
): Promise<ListWithGames> {
  const list = await prisma.gameList.findFirst({
    where: { id: listId, tournamentId },
    include: listWithGamesInclude,
  });

  if (!list) {
    throw notFound(`List ${listId} does not exist in this tournament`);
  }

  return list;
}

export interface PaginatedLists {
  items: ListDto[];
  total: number;
  limit: number;
  offset: number;
  /**
   * Which days and series exist in this tournament – exactly what the overview
   * needs for its two selection fields. Independent of the filters, so the
   * choices do not shrink while searching.
   */
  facets: ListFacets;
}

/** The days and series that occur in the lists of a tournament. */
export interface ListFacets {
  days: string[];
  series: number[];
}

/**
 * Eine Seite der Übersicht: zuerst die Listen, an denen noch gespielt wird, dann
 * die fertigen. Der gespeicherte Status taugt dafür nicht – eine Liste, die
 * niemand abgegeben hat, bleibt `OPEN`, obwohl ihr Spieltag vorbei ist, und stünde
 * sonst vor den anderen Tischen ihres Abends. Weil „läuft noch“ keine Spalte ist,
 * sind es zwei Abfragen, über deren Grenze hinweg geblättert wird.
 */
async function findListPage(
  stillPlaying: Prisma.GameListWhereInput,
  final: Prisma.GameListWhereInput,
  { limit, offset }: Pick<ListListsQuery, 'limit' | 'offset'>,
): Promise<ListWithGames[]> {
  const find = (where: Prisma.GameListWhereInput, take: number, skip: number) =>
    prisma.gameList.findMany({
      where,
      include: listWithGamesInclude,
      orderBy: [
        { matchday: 'desc' },
        { series: 'asc' },
        { table: 'asc' },
        { tableLabel: 'asc' },
        { createdAt: 'desc' },
      ],
      take,
      skip,
    });

  const [playingCount, playing] = await Promise.all([
    prisma.gameList.count({ where: stillPlaying }),
    find(stillPlaying, limit, offset),
  ]);
  const remaining = limit - playing.length;
  if (remaining === 0) return playing;
  return [...playing, ...(await find(final, remaining, Math.max(0, offset - playingCount)))];
}

export async function listLists(
  tournamentId: string,
  query: ListListsQuery,
  role: TournamentRole,
): Promise<PaginatedLists> {
  const tournament = await getTournamentRow(tournamentId);

  const where: Prisma.GameListWhereInput = { tournamentId: tournament.id };
  if (query.status) {
    where.status = query.status;
  }
  // Eine Serie des Abends: Die Listen sind nach Serie und Tisch sortiert, die
  // Auswahl liefert also die Blätter in der Reihenfolge, in der sie gespielt werden.
  if (query.series !== undefined) {
    where.series = query.series;
  }
  // `counted` asks what the list means now – handed in, or of a day that is
  // over – while `status` asks what is stored. A day with a playing time is
  // over at its "bis", so the boundary is today or already tomorrow.
  const playingFrom = parseIsoDate(playingFromIso(matchdayWindowsOf(tournament.matchdayWindows)));
  const stillPlaying: Prisma.GameListWhereInput = {
    status: 'OPEN',
    matchday: { gte: playingFrom },
  };
  const final: Prisma.GameListWhereInput = {
    OR: [{ status: 'SUBMITTED' }, { matchday: { lt: playingFrom } }],
  };
  if (query.counted !== undefined) {
    where.AND = [query.counted ? final : stillPlaying];
  }
  // `matchday` picks the evening (several tables may share it), `from`/`to`
  // span a range of them.
  if (query.matchday) {
    where.matchday = parseIsoDate(query.matchday);
  } else if (query.from || query.to) {
    where.matchday = {
      ...(query.from ? { gte: parseIsoDate(query.from) } : {}),
      ...(query.to ? { lte: parseIsoDate(query.to) } : {}),
    };
  }

  const [rows, total, dayRows, seriesRows] = await Promise.all([
    findListPage({ AND: [where, stillPlaying] }, { AND: [where, final] }, query),
    prisma.gameList.count({ where }),
    // Nur die Werte, die es wirklich gibt: So kann die Übersicht Spieltage und
    // Serien anbieten, die jenseits der geladenen Seite liegen.
    prisma.gameList.groupBy({
      by: ['matchday'],
      where: { tournamentId: tournament.id },
      orderBy: { matchday: 'desc' },
    }),
    prisma.gameList.groupBy({
      by: ['series'],
      where: {
        tournamentId: tournament.id,
        ...(query.matchday ? { matchday: parseIsoDate(query.matchday) } : {}),
      },
      orderBy: { series: 'asc' },
    }),
  ]);

  const pageDays = [...new Set(rows.map((row) => toIsoDate(row.matchday)))];
  const slotCounts = pageDays.length
    ? await prisma.gameList.groupBy({
        by: ['matchday', 'series', 'table'],
        where: {
          tournamentId: tournament.id,
          matchday: { in: pageDays.map(parseIsoDate) },
        },
        _count: { _all: true },
      })
    : [];
  const duplicateSlots = new Set(
    slotCounts
      .filter((slot) => slot._count._all > 1)
      .map((slot) => tableSlotKey(slot.matchday, slot.series, slot.table)),
  );

  return {
    items: rows.map((row) =>
      toListDto(
        row,
        listViewContext(tournament, role),
        false,
        duplicateSlots.has(tableSlotKey(row.matchday, row.series, row.table)),
      ),
    ),
    total,
    limit: query.limit,
    offset: query.offset,
    facets: {
      days: dayRows.map((row) => toIsoDate(row.matchday)),
      series: seriesRows.map((row) => row.series),
    },
  };
}

export async function getList(
  tournamentId: string,
  listId: string,
  role: TournamentRole,
): Promise<ListDto> {
  const tournament = await getTournamentRow(tournamentId);
  const list = await findListOrThrow(tournament.id, listId);
  return toListDtoWithTableContext(list, listViewContext(tournament, role), true);
}

/**
 * The result table of a list: one row per player with the account, the number
 * of won and lost Alleinspiele and the final result. It is derived from the
 * games, so it is always up to date – also while the list is being filled.
 *
 * Reading is allowed for both roles, like every other read.
 */
export async function getListResults(
  tournamentId: string,
  listId: string,
): Promise<ListResultsDto> {
  const tournament = await getTournamentRow(tournamentId);
  const list = await findListOrThrow(tournament.id, listId);

  return scoreList(
    lineupNames(list),
    list.games,
    toIsoDate(list.matchday),
    tournament.opponentBonusVariant,
  );
}

/**
 * The account ("Punktekonto") of every player after every round of the list –
 * the result table as it develops, round by round. Always derived from the
 * current games; readable by both roles, also after the list was submitted.
 */
export async function getListProgression(
  tournamentId: string,
  listId: string,
): Promise<AccountProgressionDto> {
  const tournament = await getTournamentRow(tournamentId);
  const list = await findListOrThrow(tournament.id, listId);

  return accountProgression(
    lineupNames(list),
    list.games,
    toIsoDate(list.matchday),
    tournament.opponentBonusVariant,
  );
}

/**
 * A table of a series is taken while its list is still open: a second sheet for
 * "Serie 1, Tisch 3" can only be created once the first one was handed in (or
 * its day is over – then it no longer needs to be handed in). The check is here
 * instead of a unique index, because a constraint could not tell an open list of
 * a past evening from an open list that is still being played.
 *
 * `exceptListId` is the list that is being moved onto that place itself – it
 * does not block its own table.
 */
async function assertSlotFree(
  tournament: Pick<Tournament, 'id' | 'matchdayWindows'>,
  matchday: Date,
  series: number,
  table: number,
  tableLabel: string,
  exceptListId?: string,
): Promise<void> {
  const blocking = await prisma.gameList.findFirst({
    where: {
      tournamentId: tournament.id,
      matchday,
      series,
      table,
      tableLabel,
      status: 'OPEN',
      ...(exceptListId ? { id: { not: exceptListId } } : {}),
    },
    select: { matchday: true, id: true },
  });

  if (!takesSlot(blocking, matchdayWindowsOf(tournament.matchdayWindows))) return;

  throw conflict(
    `Serie ${series}, Tisch ${table}${tableLabel} is still playing on ${toIsoDate(matchday)} – ` +
      'hand that list in first, or use another table or series',
    { listId: blocking?.id },
  );
}

async function assertTableLabelFree(
  tournamentId: string,
  matchday: Date,
  series: number,
  table: number,
  tableLabel: string,
  exceptListId?: string,
): Promise<void> {
  const existing = await prisma.gameList.findFirst({
    where: {
      tournamentId,
      matchday,
      series,
      table,
      tableLabel,
      ...(exceptListId ? { id: { not: exceptListId } } : {}),
    },
    select: { id: true },
  });
  if (existing) {
    throw conflict(
      `Serie ${series}, Tisch ${table}${tableLabel} already exists on ${toIsoDate(matchday)}`,
      { listId: existing.id, tableLabel },
    );
  }
}

export async function createList(
  tournamentId: string,
  input: CreateListInput,
  role: TournamentRole,
): Promise<ListDto> {
  const tournament = await getTournamentRow(tournamentId);
  assertMatchdayAllowed(tournament, input.matchday, role);

  const matchday = parseIsoDate(input.matchday);

  await assertTableLabelFree(
    tournament.id,
    matchday,
    input.series,
    input.table,
    input.tableLabel,
  );
  await assertSlotFree(tournament, matchday, input.series, input.table, input.tableLabel);

  assertRoomInTournament(
    'lists',
    await prisma.gameList.count({ where: { tournamentId: tournament.id } }),
    env.MAX_LISTS_PER_TOURNAMENT,
  );

  const games = input.games ?? [];
  const players = await resolveTournamentPlayers(tournament.id, input.playerNames ?? []);
  if (games.length > 0) {
    assertLineupComplete(players.length);
  }

  // The lineup is the seating order, so the dealer of the first game is the
  // first player and every following game is dealt by the next one.
  const lineup = players.map((player) => player.name);
  let previousDealer: string | null = null;

  const gameData = games.map((game, index) => {
    const dealer = nextDealer(lineup, previousDealer);
    previousDealer = dealer;
    assertDeclarerAllowed(game, lineup, dealer);

    return toGameCreateData(
      toGameProperties(game, {
        position: index + 1,
        dealer,
        players: playingPlayers(lineup, dealer),
      }),
    );
  });

  const list = await prisma.gameList.create({
    data: {
      tournamentId: tournament.id,
      matchday,
      series: input.series,
      table: input.table,
      tableLabel: input.tableLabel,
      lineup: {
        create: players.map((player, index) => ({
          position: index + 1,
          player: { connect: { id: player.id } },
        })),
      },
      games: { create: gameData },
    },
    include: listWithGamesInclude,
  });

  await recordAudit({
    tournamentId: tournament.id,
    role,
    action: 'list.created',
    details: {
      listId: list.id,
      matchday: input.matchday,
      series: input.series,
      table: input.table,
      tableLabel: input.tableLabel,
      playerNames: lineup,
    },
  });

  return toListDtoWithTableContext(list, listViewContext(tournament, role), true);
}

/**
 * Replaces the players of a list. The lineup is the seating order and therefore
 * decides who deals in which round, so it can only be changed while the list
 * has no games yet.
 */
export async function setListPlayers(
  tournamentId: string,
  listId: string,
  playerNames: readonly string[],
  role: TournamentRole,
): Promise<ListDto> {
  const tournament = await getTournamentRow(tournamentId);
  const list = await findListOrThrow(tournament.id, listId);

  assertExistingListAllowed(tournament, toIsoDate(list.matchday), role);
  assertListEditable(list.status, role);

  if (list.games.length > 0) {
    throw conflict(
      'The players of this list cannot be changed any more – it already contains games',
      { gameCount: list.games.length },
    );
  }

  const players = await resolveTournamentPlayers(tournament.id, playerNames);

  await prisma.$transaction(async (transaction) => {
    await transaction.gameListPlayer.deleteMany({ where: { listId: list.id } });
    await transaction.gameListPlayer.createMany({
      data: players.map((player, index) => ({
        listId: list.id,
        playerId: player.id,
        position: index + 1,
      })),
    });
  });

  const updated = await findListOrThrow(tournament.id, list.id);

  await recordAudit({
    tournamentId: tournament.id,
    role,
    action: 'list.lineup_changed',
    details: { ...listDetails(list), playerNames: [...playerNames] },
  });

  return toListDtoWithTableContext(updated, listViewContext(tournament, role), true);
}

/** Admin only (enforced by the route): corrects the head of the sheet – a member
 * may have written the wrong table or series. The lineup, the games and the
 * matchday stay as they are, so the list keeps its result; only the place
 * changes. A move onto a place that another open list of the same evening still
 * occupies is refused with the same 409 as the creation.
 */
export async function updateList(
  tournamentId: string,
  listId: string,
  input: UpdateListInput,
  role: TournamentRole,
): Promise<ListDto> {
  const tournament = await getTournamentRow(tournamentId);
  const list = await findListOrThrow(tournament.id, listId);

  const series = input.series ?? list.series;
  const table = input.table ?? list.table;
  const tableLabel = input.tableLabel ?? list.tableLabel;
  if (
    series === list.series &&
    table === list.table &&
    tableLabel === list.tableLabel
  ) {
    return toListDtoWithTableContext(list, listViewContext(tournament, role), true);
  }

  await assertTableLabelFree(
    tournament.id,
    list.matchday,
    series,
    table,
    tableLabel,
    list.id,
  );
  await assertSlotFree(tournament, list.matchday, series, table, tableLabel, list.id);

  const updated = await prisma.gameList.update({
    where: { id: list.id },
    data: { series, table, tableLabel },
    include: listWithGamesInclude,
  });

  await recordAudit({
    tournamentId: tournament.id,
    role,
    action: 'list.moved',
    details: {
      listId: list.id,
      matchday: toIsoDate(list.matchday),
      fromSeries: list.series,
      fromTable: list.table,
      fromTableLabel: list.tableLabel,
      series,
      table,
      tableLabel,
    },
  });

  return toListDtoWithTableContext(updated, listViewContext(tournament, role), true);
}

/** Members may delete an empty open list; admins may also remove populated lists. */
export async function deleteList(
  tournamentId: string,
  listId: string,
  role: TournamentRole,
): Promise<void> {
  const tournament = await getTournamentRow(tournamentId);
  const list = await findListOrThrow(tournament.id, listId);
  const today = todayIso();

  assertListDeletable(list.status, list.games.length, role, toIsoDate(list.matchday), today);

  const details = { ...listDetails(list), gameCount: list.games.length };

  // What a member may delete is repeated as the condition of the delete itself:
  // a game that was entered – or a submit that happened – since the list was
  // read above must not disappear with it.
  const result = await prisma.gameList.deleteMany({
    where: {
      id: list.id,
      ...(role === 'ADMIN'
        ? {}
        : { status: 'OPEN', matchday: parseIsoDate(today), games: { none: {} } }),
    },
  });
  if (result.count === 0) {
    const latest = await findListOrThrow(tournament.id, listId);
    assertListDeletable(latest.status, latest.games.length, role, toIsoDate(latest.matchday), today);
    throw conflict('The list changed while it was being deleted. Reload and try again.');
  }

  await recordAudit({ tournamentId: tournament.id, role, action: 'list.deleted', details });
}

export async function submitList(
  tournamentId: string,
  listId: string,
  role: TournamentRole,
): Promise<ListDto> {
  const tournament = await getTournamentRow(tournamentId);
  const list = await findListOrThrow(tournament.id, listId);

  // A list of a past day is final by itself, so there is nothing to hand in –
  // and it counts for the standing either way. With a playing time the same is
  // true for a list whose "bis" has passed.
  assertDayNotOver(list.matchday, 'submitted', matchdayWindowsOf(tournament.matchdayWindows));
  assertMatchdayAllowed(tournament, toIsoDate(list.matchday), role);
  // A sheet without its players cannot be handed in – there is nothing on it,
  // and nothing could be entered for it either.
  assertLineupComplete(list.lineup.length);

  // Submitting twice is always a mistake – an admin who wants a new timestamp
  // reopens the list first.
  if (list.status === 'SUBMITTED') {
    throw conflict('This list has already been submitted', {
      submittedAt: list.submittedAt ? list.submittedAt.toISOString() : null,
    });
  }

  const updated = await prisma.gameList.update({
    where: { id: list.id },
    data: { status: 'SUBMITTED', submittedAt: new Date() },
    include: listWithGamesInclude,
  });

  await recordAudit({
    tournamentId: tournament.id,
    role,
    action: 'list.submitted',
    details: listDetails(list),
  });

  return toListDtoWithTableContext(updated, listViewContext(tournament, role), true);
}

/**
 * Admin only: hands a submitted list back to the members so that the lock of
 * the submission is lifted for them.
 */
export async function reopenList(
  tournamentId: string,
  listId: string,
  role: TournamentRole,
): Promise<ListDto> {
  const tournament = await getTournamentRow(tournamentId);
  const list = await findListOrThrow(tournament.id, listId);

  assertDayNotOver(list.matchday, 'reopened', matchdayWindowsOf(tournament.matchdayWindows));

  if (list.status !== 'SUBMITTED') {
    throw conflict('This list is not submitted');
  }

  const updated = await prisma.gameList.update({
    where: { id: list.id },
    data: { status: 'OPEN', submittedAt: null },
    include: listWithGamesInclude,
  });

  await recordAudit({
    tournamentId: tournament.id,
    role,
    action: 'list.reopened',
    details: listDetails(list),
  });

  return toListDtoWithTableContext(updated, listViewContext(tournament, role), true);
}
