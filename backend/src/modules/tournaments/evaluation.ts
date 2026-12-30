import { extname } from 'node:path';
import { env } from '../../config/env.js';
import { notFound } from '../../lib/http-error.js';
import { prisma } from '../../lib/prisma.js';
import { ProcessPool } from '../../lib/process-pool.js';
import { ResultCache } from '../../lib/result-cache.js';
import { matchdayWindowsOf, playingFromIso } from '../lists/list-access.js';
import type { StandingsGroupBy } from './standings.js';
import type { StandingsOptions } from './tournament.service.js';

/**
 * The evaluations of a tournament. They read every counted game, so their cost
 * grows with the tournament. They run in worker processes (`evaluation.worker.ts`)
 * and never in the process that answers the requests.
 */
export type Evaluation =
  | { kind: 'standings'; tournamentId: string; options: StandingsOptions }
  | {
      kind: 'history';
      tournamentId: string;
      groupBy: StandingsGroupBy;
      options: StandingsOptions;
    }
  | { kind: 'player'; tournamentId: string; playerName: string }
  | { kind: 'statistics'; tournamentId: string };

/** Every worker has its own connections – by default Prisma would open many. */
function withConnectionLimit(url: string): string {
  if (/[?&]connection_limit=/.test(url)) return url;
  return `${url}${url.includes('?') ? '&' : '?'}connection_limit=2`;
}

const pool = new ProcessPool({
  // `.ts` during development, `.js` in the build.
  script: new URL(`./evaluation.worker${extname(import.meta.url)}`, import.meta.url),
  size: env.EVALUATION_WORKERS,
  memoryMb: env.EVALUATION_MEMORY_MB,
  timeoutMs: env.EVALUATION_TIMEOUT_MS,
  cooldownMs: 30_000,
  maxQueuedPerKey: 100,
  maxQueued: 500,
  env: { DATABASE_URL: withConnectionLimit(env.DATABASE_URL) },
});

// However this process ends, a worker that is still calculating ends with it.
process.on('exit', () => pool.close());

const cache = new ResultCache({
  maxBytes: env.EVALUATION_CACHE_MB * 1024 * 1024,
  // Only a safety net for changes that did not go through the API.
  maxAgeMs: 60 * 60 * 1000,
});

/**
 * What the result of an evaluation depends on: the revision of the tournament – and
 * the clock, because an open list starts to count when its day is over.
 */
async function currentVersion(tournamentId: string): Promise<string> {
  const tournament = await prisma.tournament.findUnique({
    where: { id: tournamentId },
    select: { revision: true, matchdayWindows: true },
  });
  if (!tournament) {
    throw notFound(`Tournament "${tournamentId}" does not exist`);
  }
  return `${tournament.revision} ${playingFromIso(matchdayWindowsOf(tournament.matchdayWindows))}`;
}

/**
 * Returns the finished JSON body of an evaluation – remembered from an earlier
 * request as long as nothing in the tournament has changed.
 */
export async function evaluate(evaluation: Evaluation): Promise<Buffer> {
  // Read before the calculation starts: a change in the meantime raises the revision,
  // so a result that may have missed it is never taken for a current one.
  const version = await currentVersion(evaluation.tournamentId);
  return cache.get(JSON.stringify(evaluation), version, () =>
    pool.run(evaluation.tournamentId, evaluation),
  );
}
