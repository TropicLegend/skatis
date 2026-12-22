import { Router } from 'express';
import { withTournamentLock } from '../../lib/keyed-lock.js';
import { authenticate, currentAuth } from '../../middleware/authenticate.js';
import { tournamentIdParams } from '../tournaments/tournament.schemas.js';
import { unknownListEntrySchema, unknownListParams } from './unknown-list.schemas.js';
import {
  createUnknownList,
  deleteUnknownList,
  listUnknownLists,
  updateUnknownList,
} from './unknown-list.service.js';

/** Mounted below `/api/tournaments/:tournamentId/unknown-lists`. */
export const unknownListRouter = Router({ mergeParams: true });

unknownListRouter.get('/', authenticate(), async (req, res) => {
  const { tournamentId } = tournamentIdParams.parse(req.params);
  res.json({ data: await listUnknownLists(tournamentId) });
});

/** Admin only: credits points and games to one player. */
unknownListRouter.post('/', authenticate('ADMIN'), async (req, res) => {
  const { tournamentId } = tournamentIdParams.parse(req.params);
  const body = unknownListEntrySchema.parse(req.body ?? {});
  const entry = await withTournamentLock(tournamentId, () =>
    createUnknownList(tournamentId, body, currentAuth(req).role),
  );
  res.status(201).json({ data: entry });
});

unknownListRouter.put('/:entryId', authenticate('ADMIN'), async (req, res) => {
  const { tournamentId, entryId } = unknownListParams.parse(req.params);
  const body = unknownListEntrySchema.parse(req.body ?? {});
  const entry = await withTournamentLock(tournamentId, () =>
    updateUnknownList(tournamentId, entryId, body, currentAuth(req).role),
  );
  res.json({ data: entry });
});

unknownListRouter.delete('/:entryId', authenticate('ADMIN'), async (req, res) => {
  const { tournamentId, entryId } = unknownListParams.parse(req.params);
  await withTournamentLock(tournamentId, () =>
    deleteUnknownList(tournamentId, entryId, currentAuth(req).role),
  );
  res.status(204).end();
});
