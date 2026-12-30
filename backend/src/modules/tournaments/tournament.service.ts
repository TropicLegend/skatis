import { Prisma, type Tournament } from '@prisma/client';
import { notFound, validationError } from '../../lib/http-error.js';
import { parseIsoDate, toIsoDate } from '../../lib/dates.js';
import { hashPassword, verifyPassword } from '../../lib/password.js';
import { prisma } from '../../lib/prisma.js';
import { generateTournamentId } from '../../lib/tournament-id.js';
import type { TournamentRole } from '../../lib/tokens.js';
import { recordAudit } from '../audit/audit-log.js';
import { MAX_LINEUP, MIN_LINEUP } from '../lists/game-rules.js';
import { matchdayWindowsOf, playingFromIso, type MatchdayWindows } from '../lists/list-access.js';
import {
  toUnknownListEntryDto,
  unknownListEntrySelect,
  type UnknownListEntryDto,
} from '../unknown-lists/unknown-list.mapper.js';
import { scoreList, type ListResultsDto } from '../lists/scoring.js';
import {
  SAME_PASSWORD_MESSAGE,
  type CreateTournamentInput,
  type ListTournamentsQuery,
  type UpdateTournamentInput,
} from './tournament.schemas.js';
import {
  standingsHistory,
  tournamentStandings,
  type StandingRow,
  type StandingGroupInfo,
  type StandingsGroupBy,
  type StandingsHistoryDto,
  type TournamentStandingsDto,
} from './standings.js';
import { playerGameStats, type PlayerGameStatsDto, type StatGame } from './player-stats.js';
import {
  tournamentGameStats,
  type TournamentStatisticsDto,
} from './tournament-stats.js';

/** Number of attempts to find a free tournament id. */
const MAX_ID_ATTEMPTS = 5;

/** Never select the password hashes for responses. */
export const tournamentPublicSelect = {
  id: true,
  name: true,
  matchdays: true,
  matchdayWindows: true,
  opponentBonusVariant: true,
  unknownListsEnabled: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { lists: true } },
} satisfies Prisma.TournamentSelect;

type TournamentRow = Prisma.TournamentGetPayload<{ select: typeof tournamentPublicSelect }>;

export interface TournamentDto {
  id: string;
  name: string;
  matchdays: number[];
  /** Optional playing time per weekday – `{}` when the admin set none. */
  matchdayWindows: MatchdayWindows;
  opponentBonusVariant: 'OFFICIAL' | 'MATHEMATICAL';
  /** Whether "Unbekannte Listen" can be entered and count for the standing. */
  unknownListsEnabled: boolean;
  listCount: number;
  createdAt: string;
  updatedAt: string;
}

export function toTournamentDto(tournament: TournamentRow): TournamentDto {
  return {
    id: tournament.id,
    name: tournament.name,
    matchdays: sortedDays(tournament.matchdays),
    matchdayWindows: matchdayWindowsOf(tournament.matchdayWindows),
    opponentBonusVariant: tournament.opponentBonusVariant,
    unknownListsEnabled: tournament.unknownListsEnabled,
    listCount: tournament._count.lists,
    createdAt: tournament.createdAt.toISOString(),
    updatedAt: tournament.updatedAt.toISOString(),
  };
}

function sortedDays(matchdays: readonly number[]): number[] {
  return [...matchdays].sort((a, b) => a - b);
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/**
 * Creates a tournament and returns it – including the generated `id` that has
 * to be shown in the frontend so that users can log in afterwards.
 */
export async function createTournament(input: CreateTournamentInput): Promise<TournamentDto> {
  const [adminPasswordHash, passwordHash] = await Promise.all([
    hashPassword(input.adminPassword),
    hashPassword(input.password),
  ]);

  const tournament = {
    name: input.name,
    matchdays: sortedDays(input.matchdays),
    // Ohne Angabe bleibt die Map leer – „kein Tag hat eine Spielzeit“.
    matchdayWindows: input.matchdayWindows ?? {},
    adminPasswordHash,
    passwordHash,
  };

  let lastError: unknown;

  // The id is random – retry in the (very unlikely) case of a collision.
  for (let attempt = 1; attempt <= MAX_ID_ATTEMPTS; attempt += 1) {
    try {
      const created = await prisma.tournament.create({
        data: { ...tournament, id: generateTournamentId() },
        select: tournamentPublicSelect,
      });
      return toTournamentDto(created);
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error;
      }
      lastError = error;
    }
  }

  throw lastError ?? new Error('Could not generate a unique tournament id');
}

export interface PaginatedTournaments {
  items: TournamentDto[];
  total: number;
  limit: number;
  offset: number;
}

/**
 * Lists the tournaments a session grants access to. Sessions are bound to a
 * single tournament, so `tournamentId` is always given – it keeps the endpoint
 * from leaking tournaments the caller has no password for.
 */
export async function listTournaments(
  query: ListTournamentsQuery,
  tournamentId: string,
): Promise<PaginatedTournaments> {
  const where: Prisma.TournamentWhereInput = { id: tournamentId };
  if (query.search) {
    where.name = { contains: query.search, mode: 'insensitive' };
  }

  const [rows, total] = await Promise.all([
    prisma.tournament.findMany({
      where,
      select: tournamentPublicSelect,
      orderBy: [{ createdAt: 'desc' }, { name: 'asc' }],
      take: query.limit,
      skip: query.offset,
    }),
    prisma.tournament.count({ where }),
  ]);

  return {
    items: rows.map(toTournamentDto),
    total,
    limit: query.limit,
    offset: query.offset,
  };
}

export async function getTournament(tournamentId: string): Promise<TournamentDto> {
  const tournament = await prisma.tournament.findUnique({
    where: { id: tournamentId },
    select: tournamentPublicSelect,
  });
  if (!tournament) {
    throw notFound(`Tournament "${tournamentId}" does not exist`);
  }
  return toTournamentDto(tournament);
}

/**
 * Internal helper that includes the password hashes. Never expose the returned
 * object directly – use {@link toTournamentDto} instead.
 */
export async function getTournamentRow(tournamentId: string): Promise<Tournament> {
  const tournament = await prisma.tournament.findUnique({ where: { id: tournamentId } });
  if (!tournament) {
    throw notFound(`Tournament "${tournamentId}" does not exist`);
  }
  return tournament;
}

/**
 * The standing of the tournament, built from the lists that **count**: the ones
 * that were handed in and the ones whose day is over – a list of a past
 * matchday is final even when nobody submitted it. A list that is still open on
 * its own day is not part of the tournament result yet, and reopening one drops
 * it out again, so the standing always describes what is final.
 *
 * Every list is scored with the rules of `GET …/lists/:listId/results`, and the
 * standing sums up the whole final result of a player: the Spielwerte of their
 * Alleinspiele, the flat +50 per won and -50 per lost Alleinspiel and the bonus
 * for the Alleinspiele the other players lost.
 *
 * `loadCountedResults` reads that input once for the standing and for its history
 * (`getStandingsHistory`), so the two views can never describe different data.
 */
export interface StandingsOptions {
  groupId?: string;
  grouped?: boolean;
  asOf?: string;
}

/** How many lists are read – and held in memory with all their games – at once. */
const LIST_BATCH = 500;

/**
 * The counted lists of a tournament, oldest matchday first: their result tables and
 * their games. They are read in batches, because the rows of a large tournament do
 * not fit into the memory of a worker at the same time.
 */
async function loadCountedLists(
  tournament: Tournament,
): Promise<{ results: ListResultsDto[]; games: StatGame[] }> {
  // A list counts once it was handed in – or once its day is over, which
  // with a playing time is the moment its "bis" has passed.
  const playingFrom = parseIsoDate(playingFromIso(matchdayWindowsOf(tournament.matchdayWindows)));
  const counts: Prisma.GameListWhereInput = {
    OR: [{ status: 'SUBMITTED' }, { matchday: { lt: playingFrom } }],
  };

  const results: ListResultsDto[] = [];
  const games: StatGame[] = [];
  // Most games of a tournament equal another one in everything the statistics look
  // at. Equal games share one object, so a game costs a reference.
  const knownGames = new Map<string, StatGame>();

  let after: Prisma.GameListWhereInput = {};
  for (;;) {
    const lists = await prisma.gameList.findMany({
      where: { tournamentId: tournament.id, AND: [counts, after] },
      orderBy: [{ matchday: 'asc' }, { id: 'asc' }],
      take: LIST_BATCH,
      select: {
        id: true,
        matchday: true,
        lineup: {
          orderBy: { position: 'asc' },
          select: { player: { select: { name: true } } },
        },
        games: {
          select: {
            players: true,
            declarer: true,
            timedOut: true,
            won: true,
            gameValue: true,
            gameType: true,
            hand: true,
            offen: true,
            schneiderAnnounced: true,
            schwarzAnnounced: true,
            schneider: true,
            schwarz: true,
          },
        },
      },
    });

    for (const list of lists) {
      // A sheet without its players has nothing to score: no game can be entered
      // before the lineup is complete. Such a list is left out instead of being
      // counted as an evening – and it can never take the standing down with it.
      if (list.lineup.length < MIN_LINEUP || list.lineup.length > MAX_LINEUP) continue;

      results.push(
        scoreList(
          list.lineup.map((entry) => entry.player.name),
          list.games,
          toIsoDate(list.matchday),
          tournament.opponentBonusVariant,
        ),
      );
      for (const { gameValue: _gameValue, ...game } of list.games) {
        const key = JSON.stringify(game);
        const known = knownGames.get(key);
        if (known === undefined) knownGames.set(key, game);
        games.push(known ?? game);
      }
    }

    const last = lists.at(-1);
    if (last === undefined || lists.length < LIST_BATCH) return { results, games };
    after = {
      OR: [{ matchday: { gt: last.matchday } }, { matchday: last.matchday, id: { gt: last.id } }],
    };
  }
}

async function loadCountedResults(tournamentId: string, groupId?: string): Promise<CountedResults> {
  const tournament = await getTournamentRow(tournamentId);
  if (groupId) {
    const group = await prisma.playerGroup.findFirst({
      where: { id: groupId, tournamentId: tournament.id },
      select: { id: true },
    });
    if (!group) throw notFound('Player group does not exist in this tournament');
  }

  const [roster, counted, allMatchdays, entryRows] = await Promise.all([
    prisma.player.findMany({
      where: { tournamentId: tournament.id },
      select: {
        name: true,
        hiddenFromStandings: true,
        groups: {
          select: {
            groupId: true,
            group: { select: { name: true, rank: true } },
          },
        },
      },
      orderBy: { name: 'asc' },
    }),
    loadCountedLists(tournament),
    prisma.gameList.groupBy({
      by: ['matchday'],
      where: { tournamentId: tournament.id },
      orderBy: { matchday: 'asc' },
    }),
    // Switched off, the entries stay stored but do not count.
    tournament.unknownListsEnabled
      ? prisma.unknownListEntry.findMany({
          where: { tournamentId: tournament.id },
          select: unknownListEntrySelect,
          orderBy: [{ matchday: 'asc' }, { createdAt: 'asc' }],
        })
      : [],
  ]);
  const unknownLists = entryRows.map(toUnknownListEntryDto);

  const visiblePlayers = roster.filter(
    (player) =>
      !player.hiddenFromStandings &&
      (!groupId || player.groups.some((membership) => membership.groupId === groupId)),
  );
  const groups = new Map<string, StandingGroupInfo>();
  for (const player of visiblePlayers) {
    const group = player.groups[0]?.group;
    if (group) groups.set(player.name, group);
  }

  return {
    tournamentId: tournament.id,
    roster: roster.map((player) => player.name),
    visibleRoster: visiblePlayers.map((player) => player.name),
    groups,
    results: counted.results,
    games: counted.games,
    unknownLists,
    availableMatchdays: [
      ...new Set([
        ...allMatchdays.map((entry) => toIsoDate(entry.matchday)),
        ...unknownLists.map((entry) => entry.matchday),
      ]),
    ].sort((a, b) => a.localeCompare(b)),
  };
}

/** The input of the standing, of its history and of the per-game statistics. */
interface CountedResults {
  tournamentId: string;
  roster: string[];
  visibleRoster: string[];
  groups: Map<string, StandingGroupInfo>;
  /** One result table per counted list, oldest matchday first. */
  results: ListResultsDto[];
  /** Every game of the counted lists, in the same order. */
  games: StatGame[];
  /** The "Unbekannte Listen", oldest first – empty while the feature is off. */
  unknownLists: UnknownListEntryDto[];
  availableMatchdays: string[];
}

/** The entries up to and including `asOf` – all of them without a date. */
function upTo<T extends { matchday: string }>(entries: T[], asOf?: string): T[] {
  return asOf ? entries.filter((entry) => entry.matchday <= asOf) : entries;
}

/** The standing of the tournament over all counted lists, best player first. */
export async function getTournamentStandings(
  tournamentId: string,
  options: StandingsOptions = {},
): Promise<TournamentStandingsDto> {
  const { tournamentId: id, visibleRoster, groups, results, unknownLists, availableMatchdays } =
    await loadCountedResults(tournamentId, options.groupId);
  const snapshot = options.asOf ? results.filter((result) => result.matchday <= options.asOf!) : results;
  return {
    ...tournamentStandings(id, visibleRoster, snapshot, {
      groups,
      grouped: options.grouped,
      unknownLists: upTo(unknownLists, options.asOf),
    }),
    availableMatchdays,
  };
}

/**
 * The standing at the end of every matchday – or ISO week or month – as the
 * average score per game. The series follow the standing, so a chart drawn from
 * it and the table show the same order.
 */
export async function getStandingsHistory(
  tournamentId: string,
  groupBy: StandingsGroupBy,
  options: StandingsOptions = {},
): Promise<StandingsHistoryDto> {
  const { tournamentId: id, visibleRoster, groups, results, unknownLists, availableMatchdays } =
    await loadCountedResults(tournamentId, options.groupId);
  const entries = upTo(unknownLists, options.asOf);
  const snapshot = options.asOf ? results.filter((result) => result.matchday <= options.asOf!) : results;
  const standings = tournamentStandings(id, visibleRoster, snapshot, {
    groups,
    grouped: options.grouped,
    unknownLists: entries,
  });
  const listDays = options.asOf
    ? availableMatchdays.filter((matchday) => matchday <= options.asOf!)
    : availableMatchdays;

  return standingsHistory(
    id,
    standings.players.map((player) => player.name),
    snapshot,
    groupBy,
    listDays,
    entries,
  );
}

/** The statistics of one player: his ranking row plus the numbers of his games. */
export interface PlayerStatsDto extends PlayerGameStatsDto {
  tournamentId: string;
  /** How many counted lists the numbers are built from. */
  listsCounted: number;
  /** The ranking row of the player – the same numbers `GET …/standings` reports. */
  player: StandingRow;
  /** His "Unbekannte Listen", oldest first – empty while the feature is off. */
  unknownLists: UnknownListEntryDto[];
}

/**
 * How one player took part in the rounds of the tournament and how he did there:
 * the roles he had (Alleinspieler, Gegenspieler, Eingepasst), his Erfolgsquote,
 * his Hand games and his Spielarten. The ranking row comes with it, so the page
 * gets the standing numbers from the very same request.
 */
export async function getPlayerStats(
  tournamentId: string,
  playerName: string,
): Promise<PlayerStatsDto> {
  const { tournamentId: id, roster, groups, results, games, unknownLists } =
    await loadCountedResults(tournamentId);
  const standings = tournamentStandings(id, roster, results, { groups, unknownLists });

  const player = standings.players.find((entry) => entry.name === playerName);
  if (!player) {
    throw notFound(`Player ${playerName} does not exist in the tournament ${id}`);
  }

  return {
    tournamentId: id,
    listsCounted: standings.listsCounted,
    player,
    unknownLists: unknownLists.filter((entry) => entry.playerName === player.name),
    ...playerGameStats(player.name, games),
  };
}

/**
 * Whole-tournament statistics over every counted list, independent of a player.
 * The same games feed the ranking and the player statistics; this endpoint only
 * aggregates them by outcome, Spielart and the selected Gewinnstufen.
 */
export async function getTournamentStatistics(
  tournamentId: string,
): Promise<TournamentStatisticsDto> {
  const { tournamentId: id, results, games } = await loadCountedResults(tournamentId);
  return tournamentGameStats(id, games, {
    listsCounted: results.length,
    matchdaysCounted: new Set(results.map((result) => result.matchday)).size,
  });
}

export async function updateTournament(
  tournamentId: string,
  input: UpdateTournamentInput,
  role: TournamentRole,
): Promise<TournamentDto> {
  const current = await getTournamentRow(tournamentId);

  // The login tries the admin password first, so a player password that equals
  // it would make every member an admin. Refused before anything is written.
  if (
    input.password !== undefined &&
    (await verifyPassword(input.password, current.adminPasswordHash))
  ) {
    throw validationError('Request validation failed', {
      issues: [{ path: 'password', code: 'custom', message: SAME_PASSWORD_MESSAGE }],
    });
  }

  const data: Prisma.TournamentUpdateInput = {};
  const changed: string[] = [];

  if (input.name !== undefined) {
    data.name = input.name;
    changed.push('name');
  }
  if (input.matchdays !== undefined) {
    data.matchdays = sortedDays(input.matchdays);
    changed.push('matchdays');
  }
  if (input.matchdayWindows !== undefined) {
    data.matchdayWindows = input.matchdayWindows;
    changed.push('matchdayWindows');
  }
  if (input.opponentBonusVariant !== undefined) {
    data.opponentBonusVariant = input.opponentBonusVariant;
    changed.push('opponentBonusVariant');
  }
  if (input.unknownListsEnabled !== undefined) {
    data.unknownListsEnabled = input.unknownListsEnabled;
    // The settings form always sends the switch – only a real change is logged.
    if (input.unknownListsEnabled !== current.unknownListsEnabled) {
      changed.push('unknownListsEnabled');
    }
  }
  if (input.password !== undefined) {
    data.passwordHash = await hashPassword(input.password);
    // Ein neues Spielerpasswort beendet alle laufenden Sitzungen: jedes ausgestellte
    // Token trägt die alte Version und wird von der Middleware abgelehnt.
    data.sessionVersion = { increment: 1 };
    changed.push('password');
  }

  const updated = await prisma.tournament.update({
    where: { id: tournamentId },
    data,
    select: tournamentPublicSelect,
  });

  await recordAudit({
    tournamentId,
    role,
    action: 'tournament.updated',
    // Only *which* fields changed – never the password itself. The playing
    // times are logged as weekday -> "von-bis", the wording lives in the frontend.
    details: {
      changed,
      name: updated.name,
      matchdays: updated.matchdays,
      ...(input.opponentBonusVariant === undefined
        ? {}
        : { opponentBonusVariant: updated.opponentBonusVariant }),
      ...(changed.includes('unknownListsEnabled')
        ? { unknownListsEnabled: updated.unknownListsEnabled }
        : {}),
      ...(input.matchdayWindows === undefined
        ? {}
        : { matchdayWindows: auditWindows(input.matchdayWindows) }),
    },
  });

  return toTournamentDto(updated);
}

/** The playing times as the log can store them: weekday -> `"18:00-22:30"`. */
function auditWindows(windows: MatchdayWindows): Record<string, string> {
  return Object.fromEntries(
    Object.entries(windows).map(([weekday, window]) => [weekday, `${window.from}-${window.to}`]),
  );
}

export async function deleteTournament(tournamentId: string): Promise<void> {
  const result = await prisma.tournament.deleteMany({ where: { id: tournamentId } });
  if (result.count === 0) {
    throw notFound(`Tournament "${tournamentId}" does not exist`);
  }
}

export interface TournamentAuthentication {
  role: TournamentRole;
  /** Sitzungs-Version, mit der das Token ausgestellt wird (siehe `lib/session-version.ts`). */
  sessionVersion: number;
}

/**
 * Resolves the role granted by a password. Verifies both passwords before
 * answering so that the response time does not reveal which one matched.
 * Otherwise it says why – for the log only: the caller answers both with the same
 * 401, so that the endpoint does not disclose which ids exist.
 */
export async function authenticateTournament(
  tournamentId: string,
  password: string,
): Promise<TournamentAuthentication | 'unknown_tournament' | 'wrong_password'> {
  const tournament = await prisma.tournament.findUnique({
    where: { id: tournamentId },
    select: { adminPasswordHash: true, passwordHash: true, sessionVersion: true },
  });

  if (!tournament) {
    // Hash anyway – as often as for an existing tournament, so that an unknown
    // id costs the same amount of work.
    await Promise.all([hashPassword(password), hashPassword(password)]);
    return 'unknown_tournament';
  }

  const [isAdmin, isMember] = await Promise.all([
    verifyPassword(password, tournament.adminPasswordHash),
    verifyPassword(password, tournament.passwordHash),
  ]);

  if (isAdmin) return { role: 'ADMIN', sessionVersion: tournament.sessionVersion };
  if (isMember) return { role: 'MEMBER', sessionVersion: tournament.sessionVersion };
  return 'wrong_password';
}
