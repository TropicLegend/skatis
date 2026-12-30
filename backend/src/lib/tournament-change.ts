import { ZodError } from 'zod';
import { HttpError } from './http-error.js';
import { withTournamentLock } from './keyed-lock.js';
import { logger } from './logger.js';
import { prisma } from './prisma.js';

/**
 * Runs a change of a tournament: behind the changes that are already running (see
 * `keyed-lock.ts`), and with a new revision once it is stored.
 *
 * Calculated standings are remembered together with the revision they were read at
 * (`modules/tournaments/evaluation.ts`). **Every** change of a tournament therefore
 * has to go through here, or the old numbers stay visible. The revision rises after
 * the change and before the answer: whoever reads afterwards gets the new numbers.
 */
export function changeTournament<T>(tournamentId: string, task: () => Promise<T>): Promise<T> {
  return withTournamentLock(tournamentId, async () => {
    try {
      const result = await task();
      await raiseRevision(tournamentId);
      return result;
    } catch (error) {
      // A refused change did not write anything. After any other error nobody knows.
      if (!(error instanceof HttpError) && !(error instanceof ZodError)) {
        await raiseRevision(tournamentId);
      }
      throw error;
    }
  });
}

/** Never fails: the change is stored, and an error would make the client repeat it. */
async function raiseRevision(tournamentId: string): Promise<void> {
  try {
    // Not `prisma.tournament.update`: that would touch `updatedAt`, too.
    await prisma.$executeRaw`UPDATE "tournaments" SET "revision" = "revision" + 1 WHERE "id" = ${tournamentId}`;
  } catch (error) {
    logger.error({ err: error, tournamentId }, 'could not raise the revision of a tournament');
  }
}
