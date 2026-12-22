import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { tooManyRequests } from '../src/lib/http-error.js';
import { errorHandler } from '../src/middleware/error-handler.js';
import { isSessionRevoked, revokeSession } from '../src/lib/revoked-sessions.js';
import { currentSessionVersion } from '../src/lib/session-version.js';
import { issueSessionToken } from '../src/lib/tokens.js';

// Die Middleware liest die Sitzungs-Version des Turniers und die Denylist beendeter
// Sitzungen. Die Suite läuft ohne Datenbank, also werden genau diese Abfragen
// ersetzt – alle anderen Prüfungen (Signatur, Turnierbindung, Rolle) laufen unverändert.
vi.mock('../src/lib/session-version.js', () => ({
  currentSessionVersion: vi.fn(async () => 0),
}));
vi.mock('../src/lib/revoked-sessions.js', () => ({
  isSessionRevoked: vi.fn(async () => false),
  revokeSession: vi.fn(async () => undefined),
}));

const app = createApp();

// Jeder Test startet mit der Version 0 und ohne beendete Sitzungen; einzelne Tests
// setzen das gezielt um.
beforeEach(() => {
  vi.mocked(currentSessionVersion).mockResolvedValue(0);
  vi.mocked(isSessionRevoked).mockResolvedValue(false);
  vi.mocked(revokeSession).mockClear();
});

const TOURNAMENT_ID = 'K7M2P4QX';
const OTHER_TOURNAMENT_ID = 'Z9YXWVTS';

describe('api', () => {
  it('serves the discovery document', async () => {
    const response = await request(app).get('/api');

    expect(response.status).toBe(200);
    expect(response.body.data.name).toBe('skatis-api');
    // Read from `package.json`, so a version the code does not have is impossible.
    expect(response.body.data.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(response.body.data.endpoints.createTournament).toBe('POST /api/tournaments');
    expect(response.body.data.endpoints.openSession).toContain('/session');
    expect(response.body.data.endpoints.results).toContain('/results');
    expect(response.body.data.endpoints.standings).toContain('/standings');
    expect(response.body.data.endpoints.game).toContain('DELETE');
    expect(response.body.data.endpoints.rules).toContain('/rules');
    expect(response.body.data.endpoints.nextRound).toContain('next-round');
  });

  it('reports liveness without touching the database', async () => {
    const response = await request(app).get('/api/health');

    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe('ok');
    expect(response.body.data.uptimeSeconds).toBeGreaterThanOrEqual(0);
  });

  it('serves the rules of the game without a token', async () => {
    const response = await request(app).get('/api/rules');

    expect(response.status).toBe(200);
    expect(response.body.data.gameTypes).toHaveLength(6);
    expect(response.body.data.lineup).toEqual({ min: 3, max: 5 });
  });

  it('echoes a provided request id', async () => {
    const response = await request(app).get('/api/health').set('X-Request-Id', 'test-request-id');

    expect(response.headers['x-request-id']).toBe('test-request-id');
  });

  it('answers unknown routes with the error envelope', async () => {
    const response = await request(app).get('/api/does-not-exist');

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    expect(response.body.error.requestId).toBeTypeOf('string');
    expect(response.body.error.message).toContain('does not exist');
  });

  it('answers malformed json with 400', async () => {
    const response = await request(app)
      .post('/api/tournaments')
      .set('Content-Type', 'application/json')
      .send('{"name": ');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('BAD_REQUEST');
  });

  it('validates the create payload before touching the database', async () => {
    const response = await request(app).post('/api/tournaments').send({ name: 'x' });

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.details.issues.length).toBeGreaterThan(0);
  });

  it('validates the login payload before touching the database', async () => {
    const response = await request(app)
      .post(`/api/tournaments/${TOURNAMENT_ID}/session`)
      .send({ password: '' });

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('treats a list id as opaque and leaves "does not exist" to the database', async () => {
    const response = await request(app)
      .get(`/api/tournaments/${TOURNAMENT_ID}/lists/not-a-real-list`)
      .set('Authorization', `Bearer ${issueSessionToken(TOURNAMENT_ID, 'MEMBER').token}`);

    // A list is addressed by its id, so nothing about the id itself can be
    // malformed any more – an id that is unknown is a 404 (503 here, because
    // the suite runs without a database).
    expect(response.body.error?.code).not.toBe('VALIDATION_ERROR');
  });

  it('requires a bearer token for protected endpoints', async () => {
    const response = await request(app).get(`/api/tournaments/${TOURNAMENT_ID}/lists`);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects a token that carries an older session version', async () => {
    // So sieht es nach einem Passwortwechsel aus: das Turnier steht bei 4, das
    // Token wurde noch mit 3 ausgestellt.
    vi.mocked(currentSessionVersion).mockResolvedValueOnce(4);
    const { token } = issueSessionToken(TOURNAMENT_ID, 'ADMIN', 3);

    const response = await request(app)
      .get(`/api/tournaments/${TOURNAMENT_ID}/lists`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
  });

  it('accepts a token that carries the current session version', async () => {
    vi.mocked(currentSessionVersion).mockResolvedValueOnce(7);
    const { token } = issueSessionToken(TOURNAMENT_ID, 'ADMIN', 7);

    const response = await request(app)
      .get(`/api/tournaments/${TOURNAMENT_ID}/lists`)
      .set('Authorization', `Bearer ${token}`);

    // Kommt durch die Middleware und scheitert erst an der Datenbank der Suite.
    expect(response.status).not.toBe(401);
  });

  it('rejects a token whose tournament no longer exists', async () => {
    vi.mocked(currentSessionVersion).mockResolvedValueOnce(null);
    const { token } = issueSessionToken(TOURNAMENT_ID, 'ADMIN');

    const response = await request(app)
      .get(`/api/tournaments/${TOURNAMENT_ID}/lists`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(401);
  });

  it('rejects a token that was ended with a logout', async () => {
    vi.mocked(isSessionRevoked).mockResolvedValueOnce(true);
    const { token } = issueSessionToken(TOURNAMENT_ID, 'MEMBER');

    const response = await request(app)
      .get(`/api/tournaments/${TOURNAMENT_ID}/lists`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
  });

  it('ends the presented session on logout', async () => {
    const { token } = issueSessionToken(TOURNAMENT_ID, 'MEMBER');

    const response = await request(app)
      .post(`/api/tournaments/${TOURNAMENT_ID}/session/logout`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(204);
    expect(revokeSession).toHaveBeenCalledTimes(1);
    const [tournamentId, tokenId, expiresAt] = vi.mocked(revokeSession).mock.calls[0] ?? [];
    expect(tournamentId).toBe(TOURNAMENT_ID);
    expect(tokenId).toEqual(expect.any(String));
    expect(expiresAt).toBeInstanceOf(Date);
  });

  it('needs a token to log out', async () => {
    const response = await request(app).post(`/api/tournaments/${TOURNAMENT_ID}/session/logout`);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
  });

  it('protects the tournament details', async () => {
    const response = await request(app).get(`/api/tournaments/${TOURNAMENT_ID}`);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
  });

  it('protects the tournament overview', async () => {
    const response = await request(app).get('/api/tournaments');

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
  });

  it('grows the roster only for an admin – a member may not add a player', async () => {
    const response = await request(app)
      .post(`/api/tournaments/${TOURNAMENT_ID}/players`)
      .set('Authorization', `Bearer ${issueSessionToken(TOURNAMENT_ID, 'MEMBER').token}`)
      .send({ name: 'Anna' });

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
  });

  it('keeps renaming a player for an admin', async () => {
    const response = await request(app)
      .patch(`/api/tournaments/${TOURNAMENT_ID}/players/Betr`)
      .set('Authorization', `Bearer ${issueSessionToken(TOURNAMENT_ID, 'MEMBER').token}`)
      .send({ name: 'Bert' });

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
  });

  it('keeps removing a player for an admin', async () => {
    const response = await request(app)
      .delete(`/api/tournaments/${TOURNAMENT_ID}/players/Bert`)
      .set('Authorization', `Bearer ${issueSessionToken(TOURNAMENT_ID, 'MEMBER').token}`);

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
  });

  it('rejects details of another tournament', async () => {
    const { token } = issueSessionToken(OTHER_TOURNAMENT_ID, 'MEMBER');
    const response = await request(app)
      .get(`/api/tournaments/${TOURNAMENT_ID}`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
  });

  it('rejects a token issued for another tournament', async () => {
    const { token } = issueSessionToken(OTHER_TOURNAMENT_ID, 'ADMIN');
    const response = await request(app)
      .get(`/api/tournaments/${TOURNAMENT_ID}/lists`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
  });

  it('accepts a lower case tournament id in the path', async () => {
    const { token } = issueSessionToken(TOURNAMENT_ID, 'MEMBER');
    const response = await request(app)
      .get(`/api/tournaments/${TOURNAMENT_ID.toLowerCase()}/lists`)
      .set('Authorization', `Bearer ${token}`);

    // Passed the authorisation check and reached the database lookup.
    expect(response.status).not.toBe(403);
    expect([404, 503]).toContain(response.status);
  });

  it('rejects a member token on admin only endpoints', async () => {
    const { token } = issueSessionToken(TOURNAMENT_ID, 'MEMBER');
    const response = await request(app)
      .delete(`/api/tournaments/${TOURNAMENT_ID}`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
  });

  it('requires a bearer token for the players of a tournament', async () => {
    const response = await request(app).get(`/api/tournaments/${TOURNAMENT_ID}/players`);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
  });

  it('validates a new player before touching the database', async () => {
    const { token } = issueSessionToken(TOURNAMENT_ID, 'ADMIN');
    const response = await request(app)
      .post(`/api/tournaments/${TOURNAMENT_ID}/players`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: '   ' });

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.details.issues[0].path).toBe('name');
  });

  it('lets only an admin correct the place of a list', async () => {
    const { token: memberToken } = issueSessionToken(TOURNAMENT_ID, 'MEMBER');
    const denied = await request(app)
      .patch(`/api/tournaments/${TOURNAMENT_ID}/lists/11111111-1111-1111-1111-111111111111`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ table: 5 });

    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('FORBIDDEN');

    const { token: adminToken } = issueSessionToken(TOURNAMENT_ID, 'ADMIN');
    const empty = await request(app)
      .patch(`/api/tournaments/${TOURNAMENT_ID}/lists/11111111-1111-1111-1111-111111111111`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});

    expect(empty.status).toBe(422);
    expect(empty.body.error.code).toBe('VALIDATION_ERROR');

    const reached = await request(app)
      .patch(`/api/tournaments/${TOURNAMENT_ID}/lists/11111111-1111-1111-1111-111111111111`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ series: 2, table: 5 });

    // Passed the authorisation check and reached the database lookup.
    expect([404, 503]).toContain(reached.status);
  });

  it('lets only an admin change a player standing visibility', async () => {
    const { token: memberToken } = issueSessionToken(TOURNAMENT_ID, 'MEMBER');
    const denied = await request(app)
      .patch(`/api/tournaments/${TOURNAMENT_ID}/players/Anna/standing-visibility`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ hiddenFromStandings: true });

    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('FORBIDDEN');

    const { token: adminToken } = issueSessionToken(TOURNAMENT_ID, 'ADMIN');
    const invalid = await request(app)
      .patch(`/api/tournaments/${TOURNAMENT_ID}/players/Anna/standing-visibility`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});

    expect(invalid.status).toBe(422);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('lets only an admin write unknown lists', async () => {
    const base = `/api/tournaments/${TOURNAMENT_ID}/unknown-lists`;
    const { token } = issueSessionToken(TOURNAMENT_ID, 'MEMBER');
    for (const [method, path] of [
      ['post', base],
      ['put', `${base}/entry-1`],
      ['delete', `${base}/entry-1`],
    ] as const) {
      const denied = await request(app)[method](path).set('Authorization', `Bearer ${token}`);
      expect(denied.status, `${method} ${path}`).toBe(403);
    }

    const { token: adminToken } = issueSessionToken(TOURNAMENT_ID, 'ADMIN');
    const invalid = await request(app)
      .post(base)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(invalid.status).toBe(422);
  });

  it('validates the lineup of a list before touching the database', async () => {
    const { token } = issueSessionToken(TOURNAMENT_ID, 'MEMBER');
    const response = await request(app)
      .put(`/api/tournaments/${TOURNAMENT_ID}/lists/list-1/players`)
      .set('Authorization', `Bearer ${token}`)
      .send({ playerNames: [] });

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.details.issues[0].path).toBe('playerNames');
  });

  it('validates the matchday filter of the list collection before touching the database', async () => {
    const { token } = issueSessionToken(TOURNAMENT_ID, 'MEMBER');
    const response = await request(app)
      .get(`/api/tournaments/${TOURNAMENT_ID}/lists?matchday=nonsense`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.details.issues[0].path).toBe('matchday');
  });

  it('validates the rename payload before touching the database', async () => {
    const { token } = issueSessionToken(TOURNAMENT_ID, 'ADMIN');
    const response = await request(app)
      .patch(`/api/tournaments/${TOURNAMENT_ID}/players/Anna`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: '   ' });

    expect(response.status).toBe(422);
    expect(response.body.error.details.issues[0].path).toBe('name');
  });

  it('protects the endpoints that were added last', async () => {
    const paths = [
      ['get', `/api/tournaments/${TOURNAMENT_ID}/lists/list-1/results`],
      ['get', `/api/tournaments/${TOURNAMENT_ID}/lists/list-1/next-round`],
      ['get', `/api/tournaments/${TOURNAMENT_ID}/lists/list-1/progression`],
      ['get', `/api/tournaments/${TOURNAMENT_ID}/lists/list-1/games/game-1`],
      ['patch', `/api/tournaments/${TOURNAMENT_ID}/players/Anna`],
      ['delete', `/api/tournaments/${TOURNAMENT_ID}/players/Anna`],
      ['get', `/api/tournaments/${TOURNAMENT_ID}/standings`],
      ['get', `/api/tournaments/${TOURNAMENT_ID}/standings/history`],
      ['get', `/api/tournaments/${TOURNAMENT_ID}/standings/players/Anna`],
      ['get', `/api/tournaments/${TOURNAMENT_ID}/unknown-lists`],
    ] as const;

    for (const [method, path] of paths) {
      const response = await request(app)[method](path);
      expect(response.status, `${method.toUpperCase()} ${path}`).toBe(401);
      expect(response.body.error.code).toBe('UNAUTHORIZED');
    }
  });

  it('validates the properties of a game before touching the database', async () => {
    const { token } = issueSessionToken(TOURNAMENT_ID, 'MEMBER');
    const response = await request(app)
      .post(`/api/tournaments/${TOURNAMENT_ID}/lists/2026-09-16/games`)
      .set('Authorization', `Bearer ${token}`)
      .send({ passedOut: false, declarer: 'Anna', gameType: 'GRAND', won: true });

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.details.issues[0].path).toBe('matadors');
  });

  it('accepts a passed out game and then looks for the list', async () => {
    const { token } = issueSessionToken(TOURNAMENT_ID, 'MEMBER');
    const response = await request(app)
      .post(`/api/tournaments/${TOURNAMENT_ID}/lists/2026-09-16/games`)
      .set('Authorization', `Bearer ${token}`)
      .send({ passedOut: true });

    // Valid input passed the schema, so the request reached the database.
    expect(response.status).not.toBe(422);
    expect([404, 503]).toContain(response.status);
  });

  it('rejects players of another tournament', async () => {
    const { token } = issueSessionToken(OTHER_TOURNAMENT_ID, 'ADMIN');
    const response = await request(app)
      .post(`/api/tournaments/${TOURNAMENT_ID}/players`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Anna' });

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
  });

  it('sends the hardening headers with every answer', async () => {
    const paths = ['/api/health', '/api/does-not-exist', `/api/tournaments/${TOURNAMENT_ID}/lists`];

    for (const path of paths) {
      const response = await request(app).get(path);

      expect(response.headers['x-content-type-options'], path).toBe('nosniff');
      expect(response.headers['x-frame-options'], path).toBe('DENY');
      expect(response.headers['referrer-policy'], path).toBe('no-referrer');
      // Answers carry tokens and tournament data – nothing may keep a copy.
      expect(response.headers['cache-control'], path).toBe('no-store');
      expect(response.headers['content-security-policy'], path).toContain("default-src 'none'");
      expect(response.headers['x-powered-by'], path).toBeUndefined();
    }
  });

  it('does not read a form body – only JSON', async () => {
    // A form is what another website can post from a visitor's browser without a
    // preflight. The payload below would be a valid tournament as JSON.
    const response = await request(app)
      .post('/api/tournaments')
      .type('form')
      .send({ name: 'Mittwochsrunde', adminPassword: 'admin-secret', password: 'member-secret' });

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('refuses one password for both roles before touching the database', async () => {
    const response = await request(app)
      .post('/api/tournaments')
      .send({
        name: 'Mittwochsrunde',
        adminPassword: 'das-gleiche-passwort',
        password: 'das-gleiche-passwort',
        matchdays: [3],
      });

    expect(response.status).toBe(422);
    expect(response.body.error.details.issues[0].path).toBe('password');
  });

  it('refuses a reserved player name before touching the database', async () => {
    const { token } = issueSessionToken(TOURNAMENT_ID, 'ADMIN');

    for (const name of ['..', '.', '__proto__']) {
      const created = await request(app)
        .post(`/api/tournaments/${TOURNAMENT_ID}/players`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name });
      expect(created.status, name).toBe(422);

      const renamed = await request(app)
        .patch(`/api/tournaments/${TOURNAMENT_ID}/players/Anna`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name });
      expect(renamed.status, name).toBe(422);
    }
  });

  it('announces the wait of a 429 as Retry-After', async () => {
    const limited = express();
    limited.get('/limited', () => {
      throw tooManyRequests('Too many failed attempts – try again in 42 seconds', 42);
    });
    limited.use(errorHandler);

    const response = await request(limited).get('/limited');

    expect(response.status).toBe(429);
    expect(response.headers['retry-after']).toBe('42');
    expect(response.body.error.details).toEqual({ retryAfterSeconds: 42 });
  });

  it('tells a cache that the answer depends on the origin only when it does', async () => {
    // `CORS_ORIGIN=*` (the default of the suite): every origin gets the same answer.
    const response = await request(app).get('/api/health').set('Origin', 'http://localhost:5173');

    expect(response.headers['access-control-allow-origin']).toBe('*');
    expect(response.headers.vary ?? '').not.toContain('Origin');
  });

  it('handles cors preflight requests', async () => {
    const response = await request(app)
      .options('/api/tournaments')
      .set('Origin', 'http://localhost:5173');

    expect(response.status).toBe(204);
    expect(response.headers['access-control-allow-methods']).toContain('POST');
    expect(response.headers['access-control-allow-origin']).toBe('*');
  });
});
