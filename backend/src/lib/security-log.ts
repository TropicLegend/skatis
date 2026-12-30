import type { Request, Response } from 'express';
import { logger } from './logger.js';

/**
 * Events other software reacts to: CrowdSec reads them from the log and bans the
 * addresses behind failed logins. `event`, `reason`, `clientIp` and `tournamentId`
 * are therefore an interface – see "Logging" in the README before renaming one.
 */
export type SecurityEvent =
  | {
      event: 'auth.login_failed';
      tournamentId: string;
      /** `locked`: refused without looking at the password, see `LOGIN_FAILURE_MAX`. */
      reason: 'unknown_tournament' | 'wrong_password' | 'locked';
    }
  | { event: 'auth.login_succeeded'; tournamentId: string; role: string }
  | { event: 'auth.token_rejected'; reason: 'invalid' | 'expired' | 'ended' }
  | { event: 'tournament.created'; tournamentId: string };

const MESSAGES: Record<SecurityEvent['event'], string> = {
  'auth.login_failed': 'login failed',
  'auth.login_succeeded': 'login succeeded',
  'auth.token_rejected': 'session token rejected',
  'tournament.created': 'tournament created',
};

/**
 * The address of the caller. Behind a reverse proxy it is only right when that proxy
 * is named in `TRUST_PROXY`. An IPv4 address mapped into IPv6 is written as IPv4.
 */
export function clientIp(req: Request): string | undefined {
  return req.ip?.replace(/^::ffff:(?=\d+\.)/i, '');
}

/** Writes one event. Never pass a password or a token. */
export function logSecurityEvent(req: Request, res: Response, event: SecurityEvent): void {
  const level = event.event === 'auth.login_failed' ? 'warn' : 'info';
  logger[level](
    { ...event, clientIp: clientIp(req), requestId: res.locals.requestId as string | undefined },
    MESSAGES[event.event],
  );
}
