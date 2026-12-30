import { Router } from 'express';
import { changeTournament } from '../../lib/tournament-change.js';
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
  const entry = await changeTournament(tournamentId, () =>
    createUnknownList(tournamentId, body, currentAuth(req).role),
  );
  res.status(201).json({ data: entry });
});

unknownListRouter.put('/:entryId', authenticate('ADMIN'), async (req, res) => {
  const { tournamentId, entryId } = unknownListParams.parse(req.params);
  const body = unknownListEntrySchema.parse(req.body ?? {});
  const entry = await changeTournament(tournamentId, () =>
    updateUnknownList(tournamentId, entryId, body, currentAuth(req).role),
  );
  res.json({ data: entry });
});

unknownListRouter.delete('/:entryId', authenticate('ADMIN'), async (req, res) => {
  const { tournamentId, entryId } = unknownListParams.parse(req.params);
  await changeTournament(tournamentId, () =>
    deleteUnknownList(tournamentId, entryId, currentAuth(req).role),
  );
  res.status(204).end();
});
