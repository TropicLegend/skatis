import request from 'supertest';
import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createApp } from '../src/app.js';
import type * as EnvModule from '../src/config/env.js';
import { logger } from '../src/lib/logger.js';
import { hashPassword } from '../src/lib/password.js';

const db = vi.hoisted(() => ({ tournament: null as unknown }));

vi.mock('../src/config/env.js', async (original) => {
  const module = await original<typeof EnvModule>();
  return { ...module, env: { ...module.env, TRUST_PROXY: ['loopback'], LOGIN_FAILURE_MAX: 2 } };
});
vi.mock('../src/lib/prisma.js', () => ({
  prisma: { tournament: { findUnique: () => Promise.resolve(db.tournament) } },
}));

const app = createApp();
let warn: MockInstance<typeof logger.warn>;
let info: MockInstance<typeof logger.info>;

/** The events of one kind that were written. */
function events(event: string): unknown[] {
  return [...warn.mock.calls, ...info.mock.calls]
    .map(([fields]) => fields as unknown as Record<string, unknown>)
    .filter((fields) => fields.event === event);
}

function login(tournamentId: string, forwardedFor: string, password = 'wrong-password') {
  return request(app)
    .post(`/api/tournaments/${tournamentId}/session`)
    .set('X-Forwarded-For', forwardedFor)
    .send({ password });
}

describe('security events', () => {
  beforeEach(() => {
    warn = vi.spyOn(logger, 'warn');
    info = vi.spyOn(logger, 'info');
    db.tournament = null;
  });

  it('names the caller and the reason of a failed login, but answers all the same', async () => {
    const unknown = await login('AAAAAAAA', '203.0.113.7');
    const hash = await hashPassword('the-right-one');
    db.tournament = { adminPasswordHash: hash, passwordHash: hash, sessionVersion: 0 };
    const wrong = await login('BBBBBBBB', '2001:db8::7');

    expect(events('auth.login_failed')).toMatchObject([
      { tournamentId: 'AAAAAAAA', reason: 'unknown_tournament', clientIp: '203.0.113.7' },
      { tournamentId: 'BBBBBBBB', reason: 'wrong_password', clientIp: '2001:db8::7' },
    ]);
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(unknown.body.error.message).toBe(wrong.body.error.message);
    expect(JSON.stringify([warn.mock.calls, info.mock.calls])).not.toContain('wrong-password');
  });

  it('does not believe an address the caller made up', async () => {
    await login('CCCCCCCC', '198.51.100.99, 203.0.113.7');

    expect(events('auth.login_failed')).toMatchObject([{ clientIp: '203.0.113.7' }]);
  });

  it('tells a locked tournament from a wrong password', async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) await login('DDDDDDDD', '203.0.113.7');

    expect(events('auth.login_failed')).toMatchObject([
      { reason: 'unknown_tournament' },
      { reason: 'unknown_tournament' },
      { reason: 'locked' },
    ]);
  });

  it('records a token that is not valid', async () => {
    await request(app).get('/api/tournaments').set('Authorization', 'Bearer a.b.c');

    expect(events('auth.token_rejected')).toMatchObject([{ reason: 'invalid' }]);
  });
});
