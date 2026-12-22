import { z } from 'zod';
import { todayIso } from '../../lib/dates.js';
import { playerNameSchema } from '../players/player.schemas.js';
import { isoDateSchema, tournamentIdSchema } from '../tournaments/tournament.schemas.js';

/**
 * A result without a sheet ("Unbekannte Liste") of one player. `points` is the
 * final result of the sheet including every bonus – nothing is added to it.
 * Half points exist in the mathematical variant of the opponent bonus.
 */
export const unknownListEntrySchema = z
  .strictObject({
    playerName: playerNameSchema,
    matchday: isoDateSchema.refine((day) => day <= todayIso(), {
      message: 'Das Datum darf nicht in der Zukunft liegen',
    }),
    points: z
      .number()
      .min(-100_000)
      .max(100_000)
      .multipleOf(0.5, 'Punkte sind nur in ganzen oder halben Schritten möglich'),
    games: z.number().int().min(0).max(10_000),
    note: z
      .string()
      .trim()
      .max(200)
      .nullish()
      .transform((note) => note || null),
  })
  .refine((entry) => entry.points !== 0 || entry.games !== 0, {
    message: 'Gib Punkte oder Spiele an – beides 0 ändert nichts',
    path: ['points'],
  });

export const unknownListParams = z.object({
  tournamentId: tournamentIdSchema,
  entryId: z.string().trim().min(1).max(64),
});

export type UnknownListEntryInput = z.infer<typeof unknownListEntrySchema>;
