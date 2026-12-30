import { Router, type Response } from 'express';
import { env } from '../../config/env.js';
import { unauthorized } from '../../lib/http-error.js';
import { changeTournament } from '../../lib/tournament-change.js';
import { logSecurityEvent } from '../../lib/security-log.js';
import { issueSessionToken } from '../../lib/tokens.js';
import { authenticate, currentAuth } from '../../middleware/authenticate.js';
import { attemptLimiter, type Attempt } from '../../middleware/rate-limit.js';
import { revokeSession } from '../../lib/revoked-sessions.js';
import { auditRouter } from '../audit/audit.routes.js';
import { listRouter } from '../lists/list.routes.js';
import { playerRouter } from '../players/player.routes.js';
import { playerParams } from '../players/player.schemas.js';
import { unknownListRouter } from '../unknown-lists/unknown-list.routes.js';
import { evaluate } from './evaluation.js';
import {
  authenticateTournament,
  createTournament,
  deleteTournament,
  getTournament,
  listTournaments,
  updateTournament,
} from './tournament.service.js';
import {
  createTournamentSchema,
  listTournamentsQuery,
  openSessionSchema,
  standingsHistoryQuery,
  tournamentIdParams,
  standingsQuery,
  updateTournamentSchema,
} from './tournament.schemas.js';

export const tournamentRouter = Router();

/** Sends the finished JSON of an evaluation. */
function sendJson(res: Response, body: Buffer): void {
  res.type('json').send(body);
}

/**
 * Wrong passwords are counted per tournament, no matter which address they come
 * from: they all aim at one id.
 */
const loginAttempts = attemptLimiter(env.LOGIN_FAILURE_MAX, env.RATE_LIMIT_WINDOW_MS);

/**
 * Creates a tournament from the name, both passwords and the matchdays.
 *
 * The response contains the generated `id` – show it in the frontend right
 * after creation, because it is required to log in afterwards.
 */
tournamentRouter.post('/', async (req, res) => {
  const body = createTournamentSchema.parse(req.body ?? {});
  const tournament = await createTournament(body);
  logSecurityEvent(req, res, { event: 'tournament.created', tournamentId: tournament.id });

  res.status(201).json({ data: tournament });
});

/**
 * The tournaments the presented token grants access to. Tokens are bound to a
 * single tournament, so this lists exactly that one – unauthenticated callers
 * cannot discover tournaments they do not have a password for.
 */
tournamentRouter.get('/', authenticate(), async (req, res) => {
  const { tournamentId } = currentAuth(req);
  const query = listTournamentsQuery.parse(req.query);
  const result = await listTournaments(query, tournamentId);

  res.json({
    data: result.items,
    meta: { total: result.total, limit: result.limit, offset: result.offset },
  });
});

/**
 * Opens a session: someone proves with the tournament id and one of the two
 * passwords who they are. Which password was used decides the role inside the
 * returned token.
 */
tournamentRouter.post('/:tournamentId/session', async (req, res) => {
  const { tournamentId } = tournamentIdParams.parse(req.params);
  const { password } = openSessionSchema.parse(req.body ?? {});

  // Counted before the password is checked and given back when it was right –
  // see `attemptLimiter`.
  let attempt: Attempt;
  try {
    attempt = loginAttempts.begin(tournamentId);
  } catch (error) {
    logSecurityEvent(req, res, { event: 'auth.login_failed', tournamentId, reason: 'locked' });
    throw error;
  }

  const authentication = await authenticateTournament(tournamentId, password);
  if (typeof authentication === 'string') {
    const reason = authentication;
    logSecurityEvent(req, res, { event: 'auth.login_failed', tournamentId, reason });
    throw unauthorized('Invalid tournament id or password');
  }
  attempt.release();
  const { role } = authentication;
  logSecurityEvent(req, res, { event: 'auth.login_succeeded', tournamentId, role });

  const { token, expiresAt } = issueSessionToken(
    tournamentId,
    authentication.role,
    authentication.sessionVersion,
  );
  const tournament = await getTournament(tournamentId);

  res.json({
    data: {
      tournamentId: tournament.id,
      role: authentication.role,
      token,
      expiresAt: expiresAt.toISOString(),
      tournament,
    },
  });
});

/**
 * Ends the presented session: the token is remembered as revoked, so it stops
 * working at once instead of staying valid until it expires. The client throws its
 * copy away anyway – this is what makes the token itself worthless.
 */
tournamentRouter.post('/:tournamentId/session/logout', authenticate(), async (req, res) => {
  const auth = currentAuth(req);
  await revokeSession(auth.tournamentId, auth.tokenId, auth.tokenExpiresAt);

  res.status(204).end();
});

/** Details of the tournament – any of its two roles may read them. */
tournamentRouter.get('/:tournamentId', authenticate(), async (req, res) => {
  const { tournamentId } = tournamentIdParams.parse(req.params);
  const tournament = await getTournament(tournamentId);

  res.json({ data: tournament });
});

/**
 * Returns the identity behind the presented token – useful for a frontend that
 * has a token in local storage and wants to know whether it is still valid.
 */
tournamentRouter.get('/:tournamentId/session', authenticate(), (req, res) => {
  const { tournamentId } = tournamentIdParams.parse(req.params);
  const auth = currentAuth(req);

  res.json({ data: { tournamentId, role: auth.role } });
});

/**
 * The standing of the tournament over all matchdays that were submitted,
 * ranked by the average points per game. See `standings.ts`.
 */
tournamentRouter.get('/:tournamentId/standings', authenticate(), async (req, res) => {
  const { tournamentId } = tournamentIdParams.parse(req.params);
  const { groupId, grouped, asOf } = standingsQuery.parse(req.query);
  const options = { groupId, grouped, asOf };

  sendJson(res, await evaluate({ kind: 'standings', tournamentId, options }));
});

/**
 * The same standing, but dated: where every player stood at the end of every
 * matchday – or ISO week or month – as the average score per game. Readable by
 * both roles; a frontend draws its progression chart from it.
 */
tournamentRouter.get('/:tournamentId/standings/history', authenticate(), async (req, res) => {
  const { tournamentId } = tournamentIdParams.parse(req.params);
  const { groupBy, groupId, grouped, asOf } = standingsHistoryQuery.parse(req.query);
  const options = { groupId, grouped, asOf };

  sendJson(res, await evaluate({ kind: 'history', tournamentId, groupBy, options }));
});

/**
 * How one player took part in the rounds of the tournament and how he did there:
 * how often he was the Alleinspieler, how many of those he won, his Hand games,
 * his Spielarten and how he did as a Gegenspieler. His ranking row is part of the
 * answer, so a player page is a single request. Readable by both roles.
 */
tournamentRouter.get(
  '/:tournamentId/standings/players/:playerName',
  authenticate(),
  async (req, res) => {
    const { tournamentId, playerName } = playerParams.parse(req.params);

    sendJson(res, await evaluate({ kind: 'player', tournamentId, playerName }));
  },
);

/**
 * Whole-tournament statistics over all counted lists, independent of a player:
 * totals, outcomes, Spielarten and the distribution of their Gewinnstufen.
 * Readable by both roles.
 */
tournamentRouter.get('/:tournamentId/statistics', authenticate(), async (req, res) => {
  const { tournamentId } = tournamentIdParams.parse(req.params);

  sendJson(res, await evaluate({ kind: 'statistics', tournamentId }));
});

/**
 * Admin only: change the name, the matchdays and the normal ("Spieler-")
 * password. The admin password is fixed for the lifetime of the tournament –
 * see `updateTournamentSchema`.
 */
tournamentRouter.patch('/:tournamentId', authenticate('ADMIN'), async (req, res) => {
  const { tournamentId } = tournamentIdParams.parse(req.params);
  const body = updateTournamentSchema.parse(req.body ?? {});
  const tournament = await changeTournament(tournamentId, () =>
    updateTournament(tournamentId, body, currentAuth(req).role),
  );

  res.json({ data: tournament });
});

/** Admin only: deletes the tournament including all lists and games. */
tournamentRouter.delete('/:tournamentId', authenticate('ADMIN'), async (req, res) => {
  const { tournamentId } = tournamentIdParams.parse(req.params);
  await deleteTournament(tournamentId);

  res.status(204).end();
});

tournamentRouter.use('/:tournamentId/players', playerRouter);
tournamentRouter.use('/:tournamentId/lists', listRouter);
/** Results without a sheet ("Unbekannte Listen") – written by admins only. */
tournamentRouter.use('/:tournamentId/unknown-lists', unknownListRouter);
/** The change log ("Protokoll") – readable by both roles. */
tournamentRouter.use('/:tournamentId/log', auditRouter);
