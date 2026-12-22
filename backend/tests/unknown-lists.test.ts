import { describe, expect, it } from 'vitest';
import { todayIso } from '../src/lib/dates.js';
import { scoreList, type ListResultsDto } from '../src/modules/lists/scoring.js';
import { standingsHistory, tournamentStandings } from '../src/modules/tournaments/standings.js';
import { updateTournamentSchema } from '../src/modules/tournaments/tournament.schemas.js';
import { unknownListEntrySchema } from '../src/modules/unknown-lists/unknown-list.schemas.js';

const ID = 'K7M2P4QX';
const ROSTER = ['Anna', 'Bert', 'Clara', 'Emil'];

/** Bert wins a game worth 24: 74 points for him, one game for everybody. */
function evening(matchday: string): ListResultsDto {
  return scoreList(
    ['Anna', 'Bert', 'Clara'],
    [{ players: ['Anna', 'Bert', 'Clara'], declarer: 'Bert', won: true, gameValue: 24 }],
    matchday,
  );
}

function row(standings: ReturnType<typeof tournamentStandings>, name: string) {
  const entry = standings.players.find((player) => player.name === name);
  if (!entry) throw new Error(`${name} is not part of the standing`);
  return entry;
}

describe('unknown lists in the standing', () => {
  const lists = [evening('2026-09-16'), evening('2026-09-23')];

  it('adds points and games to exactly one player', () => {
    const unknownLists = [
      { playerName: 'Bert', matchday: '2026-09-16', points: -20.5, games: 3 },
      { playerName: 'Bert', matchday: '2026-09-16', points: 100, games: 0 },
    ];
    const standings = tournamentStandings(ID, ROSTER, lists, { unknownLists });

    expect(row(standings, 'Bert')).toMatchObject({
      score: 148 + 79.5,
      gamesPlayed: 5,
      unknownPoints: 79.5,
      unknownGames: 3,
      won: 2,
      averageScore: 45.5,
    });
    expect(row(standings, 'Anna')).toMatchObject({ score: 0, gamesPlayed: 2, unknownPoints: 0 });
    expect(standings).toMatchObject({ listsCounted: 2, matchdaysCounted: 2 });
  });

  it('ranks a player who only has an unknown list, but not one without games', () => {
    const only = { playerName: 'Emil', matchday: '2026-09-16', points: 500 };
    const ranked = tournamentStandings(ID, ROSTER, lists, {
      unknownLists: [{ ...only, games: 5 }],
    });
    const unranked = tournamentStandings(ID, ROSTER, lists, {
      unknownLists: [{ ...only, games: 0 }],
    });

    expect(row(ranked, 'Emil')).toMatchObject({ rank: 1, averageScore: 100 });
    expect(row(unranked, 'Emil')).toMatchObject({ rank: null, averageScore: null, score: 500 });
  });

  it('keeps the change of the last evening when an entry is dated later', () => {
    const standings = tournamentStandings(ID, ROSTER, lists, {
      unknownLists: [
        { playerName: 'Anna', matchday: '2026-09-23', points: 10, games: 1 },
        { playerName: 'Anna', matchday: '2026-10-01', points: 200, games: 1 },
      ],
    });

    expect(row(standings, 'Bert').lastMatchdayChange).toBe(74);
    expect(row(standings, 'Anna').lastMatchdayChange).toBe(10);
  });

  it('ends the history on the numbers of the standing', () => {
    const unknownLists = [
      { playerName: 'Emil', matchday: '2026-09-20', points: 40, games: 2 },
      { playerName: 'Bert', matchday: '2026-10-01', points: -30, games: 4 },
    ];
    const standings = tournamentStandings(ID, ROSTER, lists, { unknownLists });
    const history = standingsHistory(ID, ROSTER, lists, 'matchday', [], unknownLists);
    const last = history.buckets.at(-1);

    expect(history.buckets.map((bucket) => bucket.key)).toEqual([
      '2026-09-16',
      '2026-09-20',
      '2026-09-23',
      '2026-10-01',
    ]);
    expect(history.buckets[0]?.averageScore.Emil).toBeNull();
    for (const player of standings.players) {
      expect(last?.score[player.name]).toBe(player.score);
      expect(last?.gamesPlayed[player.name]).toBe(player.gamesPlayed);
      expect(last?.averageScore[player.name]).toBe(player.averageScore);
    }
  });
});

describe('unknown list payload', () => {
  const entry = { playerName: 'Anna', matchday: '2026-09-16', points: -120.5, games: 12 };

  it('accepts negative and half points and turns an empty note into null', () => {
    expect(unknownListEntrySchema.parse({ ...entry, note: '  ' })).toEqual({
      ...entry,
      note: null,
    });
    expect(unknownListEntrySchema.safeParse({ ...entry, matchday: todayIso() }).success).toBe(true);
  });

  it.each([
    { games: -1 },
    { games: 1.5 },
    { points: 0.3 },
    { points: 0, games: 0 },
    { matchday: '2999-01-01' },
    { matchday: '2026-02-30' },
    { playerName: '' },
    { playerNames: ['Anna', 'Bert'] },
  ])('rejects %o', (change) => {
    expect(unknownListEntrySchema.safeParse({ ...entry, ...change }).success).toBe(false);
  });

  it('is switched on through the tournament settings', () => {
    expect(updateTournamentSchema.parse({ unknownListsEnabled: true })).toEqual({
      unknownListsEnabled: true,
    });
    expect(updateTournamentSchema.safeParse({ unknownListsEnabled: 'ja' }).success).toBe(false);
  });
});
