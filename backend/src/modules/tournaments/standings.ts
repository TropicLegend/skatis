import { parseIsoDate } from '../../lib/dates.js';
import type { ListResultsDto } from '../lists/scoring.js';

/**
 * The standing of a tournament.
 *
 * It is built from the result tables of the counted lists, so the two views can
 * never drift apart. A list contributes the whole final result of every player:
 *
 * * `gamesPlayed` – the games of that list the player took part in
 * * `points` – the Spielwerte of the player's own Alleinspiele (a loss debited
 *   twice)
 * * `wonBonus` / `lossPenalty` – the flat +50 per won and -50 per lost
 *   Alleinspiel; the tournament carries them over like the Spielwerte
 * * `opponentBonus` – the bonus for every Alleinspiel **another** player lost
 *   (+40 / +30 / +24 for a lineup of 3 / 4 / 5)
 *
 * `score = points + wonBonus + lossPenalty + opponentBonus` is the `total` of
 * that evening's sheet, so a score is the sum of the player's list results and
 * nothing is dropped on the way from the sheet to the standing.
 *
 * The bonus is why a player can gain points in a game they did not take part
 * in: it is paid out to the whole lineup of the list, not only to the three
 * players at the table.
 *
 * All parts are added up over the counted lists, and the ranking value is the
 * score per game played, which makes players comparable who played a different
 * number of games.
 */

export interface StandingRow {
  /** Position in the table, `1` is the best. `null` while the player has no game. */
  rank: number | null;
  name: string;
  /** Group label shown beside the player when they belong to a group. */
  group: { name: string; rank: number } | null;
  /** Games of the counted lists the player took part in, plus `unknownGames`. */
  gamesPlayed: number;
  /** Alleinspiele the player won ("Gew") – the source of `wonBonus`. */
  won: number;
  /** Alleinspiele the player lost ("Verl") – the source of `lossPenalty`. */
  lost: number;
  /**
   * Alleinspiele **other** players lost – the player's "gewonnenen Gegenspiele",
   * the source of `opponentBonus`.
   */
  opponentWon: number;
  /** Spielwerte of the player's own Alleinspiele – a loss is debited twice. */
  points: number;
  /** Flat bonus for the won Alleinspiele: `+50` each. */
  wonBonus: number;
  /** Flat penalty for the lost Alleinspiele: `-50` each. */
  lossPenalty: number;
  /** Bonus for the Alleinspiele the other players lost. */
  opponentBonus: number;
  /** Points credited through "Unbekannte Listen" – may be negative. */
  unknownPoints: number;
  /** Games credited through "Unbekannte Listen", part of `gamesPlayed`. */
  unknownGames: number;
  /** `points + wonBonus + lossPenalty + opponentBonus + unknownPoints`. */
  score: number;
  /** `score / gamesPlayed`, rounded to two decimals. `null` without a game. */
  averageScore: number | null;
  /**
   * `averageScore` projected on a series of `SESSION_GAME_COUNT` games – a
   * comparable size for players who played a different number of games.
   * `null` without a game.
   */
  averageScorePer36: number | null;
  /**
   * What the last counted matchday added to `score` – the score of that evening.
   * The last day **with a list** decides: a later "Unbekannte Liste" of a single
   * player would otherwise reset this value to 0 for everybody else.
   * `null` while nothing counts; a tournament with a single evening reports the
   * whole score here, because it is everything gained since the start.
   */
  lastMatchdayChange: number | null;
}

export interface TournamentStandingsDto {
  tournamentId: string;
  /** How many dates went into the standing. */
  matchdaysCounted: number;
  /** How many submitted lists went into the standing – a date may have several. */
  listsCounted: number;
  /** All matchdays with a list, including days that are still open. */
  availableMatchdays?: string[];
  /** The players of the tournament, best first. */
  players: StandingRow[];
}

/**
 * Number of games a series ("Serie") is measured in: `averageScorePer36` answers
 * "what would this player collect in `SESSION_GAME_COUNT` games?", so two players
 * can be compared although they played a different number of games.
 */
export const SESSION_GAME_COUNT = 36;

export interface StandingGroupInfo {
  name: string;
  rank: number;
}

export interface TournamentStandingsOptions {
  groups?: ReadonlyMap<string, StandingGroupInfo>;
  grouped?: boolean;
  /** Results without a sheet; they add to `score` and `gamesPlayed` only. */
  unknownLists?: readonly UnknownListResult[];
}

/** A credited result without a sheet ("Unbekannte Liste") of one player. */
export interface UnknownListResult {
  playerName: string;
  matchday: string;
  /** Final result including every bonus; may be negative. */
  points: number;
  games: number;
}

/** Rounds to two decimals and never returns a negative zero. */
function round2(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

/** The latest day of the entries, `null` without any. ISO dates sort as strings. */
function latestDay(entries: readonly { matchday: string }[]): string | null {
  return entries.reduce<string | null>(
    (latest, { matchday }) => (latest === null || matchday > latest ? matchday : latest),
    null,
  );
}

/** The numbers a player collected over the counted lists. */
interface Account {
  gamesPlayed: number;
  won: number;
  lost: number;
  opponentWon: number;
  points: number;
  wonBonus: number;
  lossPenalty: number;
  opponentBonus: number;
  unknownPoints: number;
  unknownGames: number;
}

/** An account that was never touched. */
function emptyAccount(): Account {
  return {
    gamesPlayed: 0,
    won: 0,
    lost: 0,
    opponentWon: 0,
    points: 0,
    wonBonus: 0,
    lossPenalty: 0,
    opponentBonus: 0,
    unknownPoints: 0,
    unknownGames: 0,
  };
}

/**
 * Builds the standing from the result tables of the counted lists. `names` is
 * the roster of the tournament – a player without a game keeps a row, but
 * without a rank.
 */
export function tournamentStandings(
  tournamentId: string,
  names: readonly string[],
  lists: readonly ListResultsDto[],
  options: TournamentStandingsOptions = {},
): TournamentStandingsDto {
  const groupOf = (name: string) => options.groups?.get(name) ?? null;
  const accounts = new Map<string, Account>();
  for (const name of names) {
    accounts.set(name, emptyAccount());
  }

  for (const list of lists) {
    for (const player of list.players) {
      // A row for a player who is not in the roster cannot happen through the
      // API; ignoring it keeps the standing consistent with the roster.
      const account = accounts.get(player.name);
      if (!account) continue;

      account.gamesPlayed += player.gamesPlayed;
      account.won += player.won;
      account.lost += player.lost;
      account.opponentWon += player.opponentWon;
      account.points += player.points;
      account.wonBonus += player.wonBonus;
      account.lossPenalty += player.lossPenalty;
      account.opponentBonus += player.opponentBonus;
    }
  }

  const unknownLists = options.unknownLists ?? [];
  for (const entry of unknownLists) {
    const account = accounts.get(entry.playerName);
    if (!account) continue;

    account.gamesPlayed += entry.games;
    account.unknownGames += entry.games;
    account.unknownPoints += entry.points;
  }

  const rows = names.map((name) => {
    const account = accounts.get(name) ?? emptyAccount();
    const score =
      account.points +
      account.wonBonus +
      account.lossPenalty +
      account.opponentBonus +
      account.unknownPoints;

    return {
      name,
      gamesPlayed: account.gamesPlayed,
      won: account.won,
      lost: account.lost,
      opponentWon: account.opponentWon,
      points: account.points,
      wonBonus: account.wonBonus,
      lossPenalty: account.lossPenalty,
      opponentBonus: account.opponentBonus,
      unknownPoints: account.unknownPoints,
      unknownGames: account.unknownGames,
      score,
      group: groupOf(name),
      // The ranking uses the unrounded average, so rounding cannot change it.
      average: account.gamesPlayed === 0 ? null : score / account.gamesPlayed,
    };
  });

  // In grouped mode, the group's priority precedes the average. Otherwise the
  // tournament keeps its normal average-first ranking.
  rows.sort((a, b) => {
    if (options.grouped) {
      const priorityA = a.group?.rank ?? Number.MAX_SAFE_INTEGER;
      const priorityB = b.group?.rank ?? Number.MAX_SAFE_INTEGER;
      if (priorityA !== priorityB) return priorityA - priorityB;
    }
    if (a.average === null || b.average === null) {
      if (a.gamesPlayed !== b.gamesPlayed) return b.gamesPlayed - a.gamesPlayed;
      return a.name.localeCompare(b.name);
    }
    return b.average - a.average || a.name.localeCompare(b.name);
  });

  // Was der letzte Spieltag gebracht hat, ist die Summe seiner Ergebnisse. Ein
  // einzelner Abend berichtet sein ganzes Ergebnis: alles, was seit dem Start dazukam.
  // Maßgeblich ist der letzte Tag mit einer Liste; nur ohne jede Liste zählt der
  // letzte Tag der unbekannten Listen.
  const lastDay = latestDay(lists) ?? latestDay(unknownLists);
  const lastChanges = new Map<string, number>();
  const addChange = (name: string, points: number) =>
    lastChanges.set(name, (lastChanges.get(name) ?? 0) + points);
  for (const list of lists) {
    if (list.matchday !== lastDay) continue;
    for (const player of list.players) addChange(player.name, player.total);
  }
  for (const entry of unknownLists) {
    if (entry.matchday === lastDay) addChange(entry.playerName, entry.points);
  }
  const lastChange = (name: string): number | null =>
    lastDay === null ? null : (lastChanges.get(name) ?? 0);

  // Equal averages share a rank, the next one continues after them.
  let rank = 0;
  let previous: number | null = null;
  let previousGroupRank: number | null = null;

  const players: StandingRow[] = rows.map((row, index) => {
    const groupRank = options.grouped ? (row.group?.rank ?? null) : null;
    if (
      row.average !== null &&
      (row.average !== previous || groupRank !== previousGroupRank)
    ) {
      rank = index + 1;
      previous = row.average;
      previousGroupRank = groupRank;
    }

    return {
      rank: row.average === null ? null : rank,
      name: row.name,
      group: row.group,
      gamesPlayed: row.gamesPlayed,
      won: row.won,
      lost: row.lost,
      opponentWon: row.opponentWon,
      points: row.points,
      wonBonus: row.wonBonus,
      lossPenalty: row.lossPenalty,
      opponentBonus: row.opponentBonus,
      unknownPoints: row.unknownPoints,
      unknownGames: row.unknownGames,
      score: row.score,
      averageScore: row.average === null ? null : round2(row.average),
      averageScorePer36: row.average === null ? null : round2(row.average * SESSION_GAME_COUNT),
      lastMatchdayChange: lastChange(row.name),
    };
  });

  return {
    tournamentId,
    matchdaysCounted: new Set(lists.map((list) => list.matchday)).size,
    listsCounted: lists.length,
    players,
  };
}

/** How the time axis of the standing history is grouped. */
export type StandingsGroupBy = 'matchday' | 'week' | 'month';

/**
 * The standing at the end of one bucket of the time axis. Every map holds one
 * entry per player, in the order of `players`.
 */
export interface StandingsHistoryBucketDto {
  /** Stable key of the bucket: `2026-09-16`, `2026-W38` or `2026-09`. */
  key: string;
  /** First and last matchday of the bucket (`YYYY-MM-DD`). */
  from: string;
  to: string;
  /** How many different matchdays went into the bucket. */
  matchdayCount: number;
  /** `score / gamesPlayed` as at the end of the bucket; `null` without a game. */
  averageScore: Record<string, number | null>;
  /** The `score` of the standing up to the end of the bucket: Spielwerte plus bonuses. */
  score: Record<string, number>;
  /** The games the player took part in up to the end of the bucket. */
  gamesPlayed: Record<string, number>;
}

export interface StandingsHistoryDto {
  tournamentId: string;
  groupBy: StandingsGroupBy;
  /** The players in the order they are handed in – the order of the series. */
  players: string[];
  /** The buckets in time order, oldest first. */
  buckets: StandingsHistoryBucketDto[];
}

/** ISO-8601 calendar week of a `YYYY-MM-DD` date, as `2026-W38`. */
function isoWeekKey(matchday: string): string {
  const date = parseIsoDate(matchday);
  const weekday = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - weekday);

  const year = date.getUTCFullYear();
  const startOfYear = Date.UTC(year, 0, 1);
  const week = Math.ceil(((date.getTime() - startOfYear) / 86_400_000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** The bucket a matchday belongs to – one date, one week or one month. */
function bucketKey(matchday: string, groupBy: StandingsGroupBy): string {
  if (groupBy === 'week') return isoWeekKey(matchday);
  if (groupBy === 'month') return matchday.slice(0, 7);
  return matchday;
}

/** The ranking value of one player: the same average the table shows. */
function averageScoreOf(score: number, gamesPlayed: number): number | null {
  return gamesPlayed === 0 ? null : round2(score / gamesPlayed);
}

/**
 * The standing at the end of every bucket of the time axis – the history of the
 * ranking, as the average score per game.
 *
 * A bucket always shows where it **ended**: all its lists are added up, so the
 * last bucket matches the standing, and its `averageScore` is the one the table
 * ranks by. That is what keeps a tournament over months comparable – a player who
 * missed an evening keeps their own average instead of falling behind.
 *
 * `names` also decides the order of the series: the service hands in the order of
 * the standing, so chart and table show the players in the same order.
 */
export function standingsHistory(
  tournamentId: string,
  names: readonly string[],
  lists: readonly ListResultsDto[],
  groupBy: StandingsGroupBy = 'matchday',
  /** Every day with at least one list – also days without a counted result yet. */
  listDays: readonly string[] = [],
  /** Results without a sheet; their days are part of the time axis, too. */
  unknownLists: readonly UnknownListResult[] = [],
): StandingsHistoryDto {
  const score: Record<string, number> = {};
  const gamesPlayed: Record<string, number> = {};
  for (const name of names) {
    score[name] = 0;
    gamesPlayed[name] = 0;
  }

  const buckets: StandingsHistoryBucketDto[] = [];
  let current: StandingsHistoryBucketDto | null = null;

  // Several lists may share a matchday. The timeline also contains days that
  // have a list but no counted result yet: they show the standing unchanged and
  // therefore keep the "Nach Zeitraum" table complete.
  const listsByDay = new Map<string, ListResultsDto[]>();
  for (const list of lists) {
    const dayLists = listsByDay.get(list.matchday) ?? [];
    dayLists.push(list);
    listsByDay.set(list.matchday, dayLists);
  }
  const unknownByDay = new Map<string, UnknownListResult[]>();
  for (const entry of unknownLists) {
    const dayEntries = unknownByDay.get(entry.matchday) ?? [];
    dayEntries.push(entry);
    unknownByDay.set(entry.matchday, dayEntries);
  }
  const timeline = [
    ...new Set([
      ...listDays,
      ...lists.map((list) => list.matchday),
      ...unknownLists.map((entry) => entry.matchday),
    ]),
  ]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));

  for (const day of timeline) {
    for (const list of listsByDay.get(day) ?? []) {
      for (const player of list.players) {
        // A player outside the roster cannot happen through the API; skipping
        // keeps the history consistent with the standing.
        if (!Object.hasOwn(score, player.name)) continue;

        score[player.name] = (score[player.name] ?? 0) + player.total;
        gamesPlayed[player.name] = (gamesPlayed[player.name] ?? 0) + player.gamesPlayed;
      }
    }

    for (const entry of unknownByDay.get(day) ?? []) {
      if (!Object.hasOwn(score, entry.playerName)) continue;

      score[entry.playerName] = (score[entry.playerName] ?? 0) + entry.points;
      gamesPlayed[entry.playerName] = (gamesPlayed[entry.playerName] ?? 0) + entry.games;
    }

    const key = bucketKey(day, groupBy);
    if (current === null || current.key !== key) {
      current = {
        key,
        from: day,
        to: day,
        matchdayCount: 1,
        averageScore: {},
        score: {},
        gamesPlayed: {},
      };
      buckets.push(current);
    } else if (current.to !== day) {
      current.to = day;
      current.matchdayCount += 1;
    }

    current.score = { ...score };
    current.gamesPlayed = { ...gamesPlayed };
    current.averageScore = Object.fromEntries(
      names.map((name) => [name, averageScoreOf(score[name] ?? 0, gamesPlayed[name] ?? 0)]),
    );
  }

  return { tournamentId, groupBy, players: [...names], buckets };
}
