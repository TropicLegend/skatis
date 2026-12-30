import { setPriority } from 'node:os';
import { serviceUnavailable } from '../../lib/http-error.js';
import { logger } from '../../lib/logger.js';
import type { WorkerReply } from '../../lib/process-pool.js';
import { mapError } from '../../middleware/error-handler.js';
import type { Evaluation } from './evaluation.js';
import {
  getPlayerStats,
  getStandingsHistory,
  getTournamentStandings,
  getTournamentStatistics,
} from './tournament.service.js';

/** The process behind `evaluate()`: one evaluation at a time, answered as JSON. */

/** The server holds an answer in memory until the client has read it. */
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

function run(evaluation: Evaluation): Promise<unknown> {
  switch (evaluation.kind) {
    case 'standings':
      return getTournamentStandings(evaluation.tournamentId, evaluation.options);
    case 'history':
      return getStandingsHistory(
        evaluation.tournamentId,
        evaluation.groupBy,
        evaluation.options,
      );
    case 'player':
      return getPlayerStats(evaluation.tournamentId, evaluation.playerName);
    case 'statistics':
      return getTournamentStatistics(evaluation.tournamentId);
  }
}

async function answer(evaluation: Evaluation): Promise<WorkerReply> {
  try {
    const body = Buffer.from(JSON.stringify({ data: await run(evaluation) }));
    if (body.byteLength > MAX_RESPONSE_BYTES) {
      throw serviceUnavailable('The evaluation of this tournament is too large');
    }
    return { ok: true, body };
  } catch (error) {
    const mapped = mapError(error);
    if (mapped.status >= 500) logger.error({ err: error }, 'evaluation failed');
    return { ok: false, error: mapped };
  }
}

// On a busy machine the process that answers the requests goes first.
try {
  setPriority(10);
} catch {
  // Only a preference – not every system allows it.
}

// Ctrl+C reaches the whole process group; the server decides when a worker ends.
process.on('SIGINT', () => undefined);
process.on('disconnect', () => process.exit());

process.on('message', (evaluation) => {
  void answer(evaluation as Evaluation).then((reply) => process.send?.(reply));
});
