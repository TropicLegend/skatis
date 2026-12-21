import { describe, expect, it } from 'vitest';
import {
  createTournamentSchema,
  listTournamentsQuery,
  openSessionSchema,
  standingsHistoryQuery,
  standingsQuery,
  tournamentIdSchema,
  updateTournamentSchema,
} from '../src/modules/tournaments/tournament.schemas.js';
import {
  createListSchema,
  listListsQuery,
  setListPlayersSchema,
  updateListSchema,
} from '../src/modules/lists/list.schemas.js';
import { gameSchema, playedGameSchema } from '../src/modules/lists/game.schemas.js';
import {
  createPlayerGroupSchema,
  createPlayerSchema,
  lineupSchema,
  playerParams,
  setPlayerGroupMembersSchema,
  renamePlayerSchema,
  updatePlayerGroupSchema,
} from '../src/modules/players/player.schemas.js';

const validTournament = {
  name: 'Mittwochsrunde',
  adminPassword: 'admin-secret',
  password: 'member-secret',
  matchdays: [3],
};

describe('createTournamentSchema', () => {
  it('accepts a valid payload', () => {
    expect(createTournamentSchema.parse(validTournament)).toEqual(validTournament);
  });

  it('trims the name', () => {
    const parsed = createTournamentSchema.parse({ ...validTournament, name: '  Skatabend  ' });
    expect(parsed.name).toBe('Skatabend');
  });

  it('rejects unknown or missing fields', () => {
    expect(() => createTournamentSchema.parse({ ...validTournament, name: undefined })).toThrow();
    expect(() => createTournamentSchema.parse({ ...validTournament, name: 'x' })).toThrow();
  });

  it('rejects duplicate weekdays', () => {
    expect(() => createTournamentSchema.parse({ ...validTournament, matchdays: [3, 3] })).toThrow();
  });

  it('accepts clearing every matchday through the update schema', () => {
    expect(updateTournamentSchema.parse({ matchdays: [] })).toEqual({ matchdays: [] });
  });

  it('rejects weekdays outside of 1..7', () => {
    expect(() => createTournamentSchema.parse({ ...validTournament, matchdays: [0] })).toThrow();
    expect(() => createTournamentSchema.parse({ ...validTournament, matchdays: [8] })).toThrow();
  });

  it('accepts empty matchdays – the tournament is then closed for new lists', () => {
    expect(createTournamentSchema.parse({ ...validTournament, matchdays: [] }).matchdays).toEqual([]);
  });

  it('rejects short passwords', () => {
    expect(() => createTournamentSchema.parse({ ...validTournament, password: 'short' })).toThrow();
  });

  it('rejects names with slashes', () => {
    expect(() => createTournamentSchema.parse({ ...validTournament, name: 'a/b' })).toThrow();
  });

  it('accepts optional playing times', () => {
    const windows = { '3': { from: '18:00', to: '22:30' } };
    expect(createTournamentSchema.parse({ ...validTournament, matchdayWindows: windows })).toEqual({
      ...validTournament,
      matchdayWindows: windows,
    });
    expect(createTournamentSchema.parse(validTournament).matchdayWindows).toBeUndefined();
  });

  it('refuses one password for both roles', () => {
    // The login tries the admin password first – a shared password would make
    // every member an admin.
    const result = createTournamentSchema.safeParse({
      ...validTournament,
      adminPassword: 'das-gleiche-passwort',
      password: 'das-gleiche-passwort',
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['password']);
  });

  it('compares the passwords the way they are hashed', () => {
    // "ﬁ" (U+FB01) and "fi" are the same password after NFKC.
    expect(() =>
      createTournamentSchema.parse({
        ...validTournament,
        adminPassword: 'ﬁnale-2026',
        password: 'finale-2026',
      }),
    ).toThrow();
  });

  it('rejects invalid playing times', () => {
    expect(() =>
      createTournamentSchema.parse({
        ...validTournament,
        matchdayWindows: { '3': { from: '22:00', to: '18:00' } },
      }),
    ).toThrow();
    expect(() =>
      createTournamentSchema.parse({
        ...validTournament,
        matchdayWindows: { '3': { from: '8:00', to: '22:30' } },
      }),
    ).toThrow();
  });
});

describe('updateTournamentSchema', () => {
  it('accepts a partial update', () => {
    expect(updateTournamentSchema.parse({ matchdays: [1, 4] })).toEqual({ matchdays: [1, 4] });
  });

  it('accepts both opponent bonus variants and rejects unknown variants', () => {
    expect(updateTournamentSchema.parse({ opponentBonusVariant: 'OFFICIAL' })).toEqual({
      opponentBonusVariant: 'OFFICIAL',
    });
    expect(updateTournamentSchema.parse({ opponentBonusVariant: 'MATHEMATICAL' })).toEqual({
      opponentBonusVariant: 'MATHEMATICAL',
    });
    expect(() => updateTournamentSchema.parse({ opponentBonusVariant: 'CUSTOM' })).toThrow();
  });

  it('accepts a new player password', () => {
    expect(updateTournamentSchema.parse({ password: 'neues-geheimnis' })).toEqual({
      password: 'neues-geheimnis',
    });
  });

  it('rejects an empty update', () => {
    expect(() => updateTournamentSchema.parse({})).toThrow();
  });

  it('rejects a new admin password – it is fixed for the lifetime of a tournament', () => {
    expect(() => updateTournamentSchema.parse({ adminPassword: 'neues-admin-secret' })).toThrow();
  });

  it('rejects unknown fields instead of ignoring them', () => {
    expect(() =>
      updateTournamentSchema.parse({ matchdays: [3], adminPassword: 'neues-admin-secret' }),
    ).toThrow();
  });

  it('accepts optional playing times per matchday', () => {
    const windows = { '3': { from: '18:00', to: '22:30' }, '5': { from: '19:00', to: '23:59' } };
    expect(updateTournamentSchema.parse({ matchdayWindows: windows })).toEqual({
      matchdayWindows: windows,
    });
    // Ein leeres Objekt nimmt alle Spielzeiten zurück.
    expect(updateTournamentSchema.parse({ matchdayWindows: {} })).toEqual({ matchdayWindows: {} });
  });

  it('rejects a playing time that does not end after it starts', () => {
    expect(() =>
      updateTournamentSchema.parse({ matchdayWindows: { '3': { from: '22:00', to: '18:00' } } }),
    ).toThrow();
    expect(() =>
      updateTournamentSchema.parse({ matchdayWindows: { '3': { from: '18:00', to: '18:00' } } }),
    ).toThrow();
  });

  it('rejects malformed playing times and weekdays', () => {
    expect(() =>
      updateTournamentSchema.parse({ matchdayWindows: { '3': { from: '8:00', to: '22:30' } } }),
    ).toThrow();
    expect(() =>
      updateTournamentSchema.parse({ matchdayWindows: { '3': { from: '18:00', to: '24:00' } } }),
    ).toThrow();
    expect(() =>
      updateTournamentSchema.parse({ matchdayWindows: { '8': { from: '18:00', to: '22:30' } } }),
    ).toThrow();
    expect(() =>
      updateTournamentSchema.parse({
        matchdayWindows: { '3': { from: '18:00', to: '22:30', extra: 1 } },
      }),
    ).toThrow();
  });
});

describe('player group schemas', () => {
  it('accepts trimmed group names and unique tournament player names', () => {
    expect(createPlayerGroupSchema.parse({ name: '  Gruppe A  ', rank: 1 })).toEqual({
      name: 'Gruppe A',
      rank: 1,
    });
    expect(setPlayerGroupMembersSchema.parse({ playerNames: ['Anna', 'Bert'] })).toEqual({
      playerNames: ['Anna', 'Bert'],
    });
    expect(setPlayerGroupMembersSchema.parse({ playerNames: [] })).toEqual({ playerNames: [] });
  });

  it('rejects empty group names, control characters, and duplicate members', () => {
    expect(() => createPlayerGroupSchema.parse({ name: '  ' })).toThrow();
    expect(() => createPlayerGroupSchema.parse({ name: 'Gruppe A', rank: 0 })).toThrow();
    expect(() => createPlayerGroupSchema.parse({ name: 'A\nB' })).toThrow();
    expect(() => setPlayerGroupMembersSchema.parse({ playerNames: ['Anna', 'Anna'] })).toThrow();
  });

  it('allows admins to change a group name or rank', () => {
    expect(updatePlayerGroupSchema.parse({ rank: 2 })).toEqual({ rank: 2 });
    expect(updatePlayerGroupSchema.parse({ name: 'Liga B', rank: 3 })).toEqual({
      name: 'Liga B',
      rank: 3,
    });
    expect(() => updatePlayerGroupSchema.parse({})).toThrow();
  });
});

describe('standings query filters', () => {
  it('defaults to all players and current standings', () => {
    expect(standingsQuery.parse({})).toEqual({ grouped: false });
    expect(standingsHistoryQuery.parse({})).toEqual({ groupBy: 'matchday', grouped: false });
  });

  it('accepts grouped sorting and a historical matchday', () => {
    expect(standingsQuery.parse({ grouped: 'true', asOf: '2026-10-20' })).toEqual({
      grouped: true,
      asOf: '2026-10-20',
    });
    expect(() => standingsQuery.parse({ asOf: '2026-02-30' })).toThrow();
  });
});

describe('listTournamentsQuery', () => {
  it('applies pagination defaults', () => {
    expect(listTournamentsQuery.parse({})).toEqual({ limit: 20, offset: 0 });
  });

  it('coerces query strings', () => {
    expect(listTournamentsQuery.parse({ limit: '5', offset: '10' })).toEqual({
      limit: 5,
      offset: 10,
    });
  });

  it('rejects out of range pagination', () => {
    expect(() => listTournamentsQuery.parse({ limit: '1000' })).toThrow();
    expect(() => listTournamentsQuery.parse({ offset: '-1' })).toThrow();
  });
});

describe('tournamentIdSchema', () => {
  it('normalises the id so that it is case insensitive', () => {
    expect(tournamentIdSchema.parse('  k7m2p4qx ')).toBe('K7M2P4QX');
  });

  it('rejects empty ids', () => {
    expect(() => tournamentIdSchema.parse('')).toThrow();
  });
});

describe('openSessionSchema', () => {
  it('accepts the password on its own – the tournament comes from the path', () => {
    expect(openSessionSchema.parse({ password: 'secret' })).toEqual({ password: 'secret' });
  });

  it('rejects a missing or empty password', () => {
    expect(() => openSessionSchema.parse({})).toThrow();
    expect(() => openSessionSchema.parse({ password: '' })).toThrow();
  });
});

describe('players', () => {
  it('accepts a plain name and trims it', () => {
    expect(createPlayerSchema.parse({ name: '  Anna  ' })).toEqual({ name: 'Anna' });
  });

  it('rejects a blank name', () => {
    expect(() => createPlayerSchema.parse({ name: '   ' })).toThrow();
  });

  it('rejects names longer than 64 characters', () => {
    expect(() => createPlayerSchema.parse({ name: 'a'.repeat(65) })).toThrow();
  });

  it('refuses names a browser would resolve as a path', () => {
    // `…/players/..` is `…/` once a browser has normalised it: the rename of
    // such a player would reach the tournament instead.
    expect(() => createPlayerSchema.parse({ name: '.' })).toThrow();
    expect(() => createPlayerSchema.parse({ name: '..' })).toThrow();
    expect(() => renamePlayerSchema.parse({ name: ' .. ' })).toThrow();
    expect(createPlayerSchema.parse({ name: 'J. R.' })).toEqual({ name: 'J. R.' });
    expect(createPlayerSchema.parse({ name: '...' })).toEqual({ name: '...' });
  });

  it('refuses a name that is no usable key of a result table', () => {
    expect(() => createPlayerSchema.parse({ name: '__proto__' })).toThrow();
    expect(() => renamePlayerSchema.parse({ name: '__proto__' })).toThrow();
    // Only that one name is special – these are ordinary keys.
    expect(createPlayerSchema.parse({ name: 'constructor' })).toEqual({ name: 'constructor' });
    expect(createPlayerSchema.parse({ name: 'toString' })).toEqual({ name: 'toString' });
  });

  it('refuses control characters in a name', () => {
    expect(() => createPlayerSchema.parse({ name: 'Anna\nBert' })).toThrow();
    expect(() => createPlayerSchema.parse({ name: 'Anna\u0000' })).toThrow();
    expect(() => createPlayerSchema.parse({ name: 'An\u001bna' })).toThrow();
    expect(createPlayerSchema.parse({ name: 'Jörg-Peter Müller' })).toEqual({
      name: 'Jörg-Peter Müller',
    });
  });

  it('still addresses a player whose name predates these rules', () => {
    expect(playerParams.parse({ tournamentId: 'k7m2p4qx', playerName: '..' })).toEqual({
      tournamentId: 'K7M2P4QX',
      playerName: '..',
    });
  });

  it('rejects a lineup that contains a player twice', () => {
    expect(() => lineupSchema.parse(['Anna', 'Anna', 'Bert'])).toThrow();
    expect(() => lineupSchema.parse(['Anna', ' Anna ', 'Bert'])).toThrow();
  });

  it('rejects a lineup of fewer than 3 or more than 5 players', () => {
    expect(() => lineupSchema.parse(['Anna', 'Bert'])).toThrow();
    expect(() => lineupSchema.parse(['Anna', 'Bert', 'Clara', 'Dora', 'Emil', 'Frida'])).toThrow();
  });

  it('accepts a lineup of 3, 4 or 5 names in seating order', () => {
    expect(lineupSchema.parse(['Anna', 'Bert', 'Clara'])).toHaveLength(3);
    expect(lineupSchema.parse(['Anna', 'Bert', 'Clara', 'Dora'])).toHaveLength(4);
    expect(lineupSchema.parse(['Anna', 'Bert', 'Clara', 'Dora', 'Emil'])).toHaveLength(5);
  });

  it('requires a complete lineup when the lineup is replaced', () => {
    expect(() => setListPlayersSchema.parse({ playerNames: [] })).toThrow();
    expect(setListPlayersSchema.parse({ playerNames: ['Anna', 'Bert', 'Clara'] })).toEqual({
      playerNames: ['Anna', 'Bert', 'Clara'],
    });
  });
});

describe('gameSchema – played games', () => {
  const validGame = {
    passedOut: false,
    declarer: 'Anna',
    gameType: 'GRAND',
    matadors: { suit: 'WITH', count: 2 },
    won: true,
  };

  it('accepts a grand game and fills in the levels', () => {
    expect(playedGameSchema.parse(validGame)).toEqual({
      ...validGame,
      hand: false,
      schneiderAnnounced: false,
      schwarzAnnounced: false,
      offen: false,
      schneider: false,
      schwarz: false,
    });
  });

  it('requires the result of the game', () => {
    expect(() =>
      playedGameSchema.parse({ passedOut: false, declarer: 'Anna', gameType: 'NULL' }),
    ).toThrow();
  });

  it('requires the announced levels to build on each other', () => {
    expect(() => playedGameSchema.parse({ ...validGame, schneiderAnnounced: true })).toThrow();
    expect(() =>
      playedGameSchema.parse({ ...validGame, hand: true, schwarzAnnounced: true }),
    ).toThrow();
    expect(() =>
      playedGameSchema.parse({ ...validGame, hand: true, schneiderAnnounced: true, offen: true }),
    ).toThrow();
  });

  it('accepts Hand, Schneider Ang., Schwarz Ang. and Offen together with the played levels', () => {
    const parsed = playedGameSchema.parse({
      ...validGame,
      hand: true,
      schneiderAnnounced: true,
      schwarzAnnounced: true,
      offen: true,
      schneider: true,
      schwarz: true,
    });

    expect(parsed.offen).toBe(true);
    expect(parsed.schneider).toBe(true);
    expect(parsed.schwarz).toBe(true);
  });

  it('requires the played level whenever a level was announced', () => {
    expect(() =>
      playedGameSchema.parse({ ...validGame, hand: true, schneiderAnnounced: true }),
    ).toThrow(/Schneider Ang\. requires Schneider/);
    expect(() =>
      playedGameSchema.parse({
        ...validGame,
        hand: true,
        schneiderAnnounced: true,
        schwarzAnnounced: true,
        schneider: true,
      }),
    ).toThrow(/Schwarz Ang\. requires Schwarz/);
  });

  it('requires Spitzen for a suit or grand game', () => {
    expect(() => playedGameSchema.parse({ ...validGame, matadors: null })).toThrow();
  });

  it('limits the Spitzen to 4 for grand and 11 for the suits', () => {
    expect(() =>
      playedGameSchema.parse({ ...validGame, matadors: { suit: 'WITH', count: 5 } }),
    ).toThrow();
    expect(() =>
      playedGameSchema.parse({
        ...validGame,
        gameType: 'PIK',
        matadors: { suit: 'WITH', count: 12 },
      }),
    ).toThrow();
    expect(
      playedGameSchema.parse({
        ...validGame,
        gameType: 'PIK',
        matadors: { suit: 'WITHOUT', count: 11 },
      }).matadors,
    ).toEqual({ suit: 'WITHOUT', count: 11 });
  });

  it('rejects Spitzen for a null game', () => {
    expect(() =>
      playedGameSchema.parse({
        passedOut: false,
        declarer: 'Anna',
        gameType: 'NULL',
        won: true,
        matadors: { suit: 'WITH', count: 1 },
      }),
    ).toThrow();
  });

  it('rejects Schneider Ang. and Schwarz Ang. for a null game', () => {
    expect(() =>
      playedGameSchema.parse({
        passedOut: false,
        declarer: 'Anna',
        gameType: 'NULL',
        won: true,
        hand: true,
        schneiderAnnounced: true,
      }),
    ).toThrow();
  });

  it('accepts a null game with Hand and Offen', () => {
    const parsed = playedGameSchema.parse({
      passedOut: false,
      declarer: 'Anna',
      gameType: 'NULL',
      won: true,
      hand: true,
      offen: true,
    });

    expect(parsed.hand).toBe(true);
    expect(parsed.offen).toBe(true);
  });

  it('rejects Schneider and Schwarz for a null game', () => {
    expect(() =>
      playedGameSchema.parse({
        passedOut: false,
        declarer: 'Anna',
        gameType: 'NULL',
        won: true,
        schneider: true,
      }),
    ).toThrow();
    expect(() =>
      playedGameSchema.parse({
        passedOut: false,
        declarer: 'Anna',
        gameType: 'NULL',
        won: true,
        schwarz: true,
      }),
    ).toThrow();
  });

  it('requires Schwarz to be combined with Schneider', () => {
    expect(() => playedGameSchema.parse({ ...validGame, schwarz: true })).toThrow();
    expect(playedGameSchema.parse({ ...validGame, schneider: true, schwarz: true })).toBeTruthy();
  });

  it('ignores the properties the API derives itself', () => {
    const parsed = playedGameSchema.parse({
      ...validGame,
      position: 7,
      dealer: 'Bert',
      players: ['Anna', 'Bert', 'Clara', 'Dora'],
      gameValue: 999,
    });

    expect(parsed).not.toHaveProperty('position');
    expect(parsed).not.toHaveProperty('gameValue');
  });
});

describe('gameSchema – passed out games', () => {
  it('accepts a game that was passed out', () => {
    expect(gameSchema.parse({ passedOut: true })).toEqual({ passedOut: true });
  });

  it('accepts Zeit ausgelaufen as the reason why nobody played', () => {
    expect(gameSchema.parse({ passedOut: true, timedOut: true })).toEqual({
      passedOut: true,
      timedOut: true,
    });
    expect(() => gameSchema.parse({ passedOut: true, timedOut: 'ja' })).toThrow();
  });

  it('requires the Alleinspieler when the game was played', () => {
    expect(() => gameSchema.parse({ passedOut: false, gameType: 'GRAND', won: true })).toThrow();
  });

  it('requires the decision between Alleinspieler and Eingepasst', () => {
    expect(() => gameSchema.parse({ declarer: 'Anna', gameType: 'NULL', won: true })).toThrow();
  });
});

describe('listListsQuery', () => {
  it('accepts a serie of a matchday', () => {
    expect(listListsQuery.parse({ series: '2' })).toEqual({ series: 2, limit: 20, offset: 0 });
    expect(listListsQuery.parse({ matchday: '2026-09-16', series: 2 })).toEqual({
      matchday: '2026-09-16',
      series: 2,
      limit: 20,
      offset: 0,
    });
  });

  it('rejects a serie outside of the sheet range', () => {
    expect(() => listListsQuery.parse({ series: 0 })).toThrow();
    expect(() => listListsQuery.parse({ series: 'alle' })).toThrow();
  });
});

describe('updateListSchema', () => {
  it('accepts a partial update', () => {
    expect(updateListSchema.parse({ table: 5 })).toEqual({ table: 5 });
    expect(updateListSchema.parse({ series: 2, table: 3 })).toEqual({ series: 2, table: 3 });
    expect(updateListSchema.parse({ tableLabel: 'b' })).toEqual({ tableLabel: 'B' });
  });

  it('reads the numbers from strings as well', () => {
    expect(updateListSchema.parse({ series: '2' })).toEqual({ series: 2 });
  });

  it('requires at least one of the two numbers', () => {
    expect(() => updateListSchema.parse({})).toThrow();
  });

  it('rejects numbers outside of the sheet range', () => {
    expect(() => updateListSchema.parse({ series: 0 })).toThrow();
    expect(() => updateListSchema.parse({ table: 1000 })).toThrow();
    expect(() => updateListSchema.parse({ table: 1.5 })).toThrow();
  });

  it('rejects everything else in the body – the matchday does not move', () => {
    expect(() => updateListSchema.parse({ matchday: '2026-09-16' })).toThrow();
    expect(() => updateListSchema.parse({ series: 2, unknown: true })).toThrow();
  });
});

describe('createListSchema', () => {
  it('accepts a list of a series and a table', () => {
    expect(createListSchema.parse({ matchday: '2026-09-16', series: 1, table: 3 })).toEqual({
      matchday: '2026-09-16',
      series: 1,
      table: 3,
      tableLabel: 'A',
    });
  });

  it('normalizes table labels and rejects non-letter labels', () => {
    const base = { matchday: '2026-09-16', series: 1, table: 1 };
    expect(createListSchema.parse({ ...base, tableLabel: ' b ' }).tableLabel).toBe('B');
    expect(createListSchema.parse({ ...base, tableLabel: 'aa' }).tableLabel).toBe('AA');
    expect(() => createListSchema.parse({ ...base, tableLabel: 'A1' })).toThrow();
  });

  it('reads the numbers of the head from strings as well', () => {
    const parsed = createListSchema.parse({ matchday: '2026-09-16', series: '2', table: '7' });
    expect(parsed.series).toBe(2);
    expect(parsed.table).toBe(7);
  });

  it('requires the series and the table of the sheet', () => {
    expect(() => createListSchema.parse({ matchday: '2026-09-16', series: 1 })).toThrow();
    expect(() => createListSchema.parse({ matchday: '2026-09-16', table: 1 })).toThrow();
  });

  it('rejects a series or table that is not a positive integer', () => {
    const base = { matchday: '2026-09-16', series: 1, table: 1 };
    expect(() => createListSchema.parse({ ...base, series: 0 })).toThrow();
    expect(() => createListSchema.parse({ ...base, table: -1 })).toThrow();
    expect(() => createListSchema.parse({ ...base, table: 1.5 })).toThrow();
    expect(() => createListSchema.parse({ ...base, series: 'Tisch A' })).toThrow();
  });

  it('rejects an impossible date', () => {
    expect(() => createListSchema.parse({ matchday: '2026-02-30', series: 1, table: 1 })).toThrow();
    expect(() => createListSchema.parse({ matchday: '16.09.2026', series: 1, table: 1 })).toThrow();
  });

  it('accepts a list with a lineup and games in one request', () => {
    const parsed = createListSchema.parse({
      matchday: '2026-09-16',
      series: 1,
      table: 2,
      playerNames: ['Anna', 'Bert', 'Clara'],
      games: [
        { passedOut: true },
        { passedOut: false, declarer: 'Anna', gameType: 'NULL', won: true },
      ],
    });

    expect(parsed.games).toHaveLength(2);
    expect(parsed.playerNames).toHaveLength(3);
    expect(parsed.table).toBe(2);
  });

  it('rejects an incomplete lineup', () => {
    expect(() =>
      createListSchema.parse({
        matchday: '2026-09-16',
        series: 1,
        table: 1,
        playerNames: ['Anna', 'Bert'],
      }),
    ).toThrow();
  });
});
