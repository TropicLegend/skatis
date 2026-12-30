import { conflict } from './http-error.js';

/** Refuses to add one more when a tournament already holds `max` of them. */
export function assertRoomInTournament(what: string, count: number, max: number): void {
  if (count < max) return;
  throw conflict(`A tournament holds at most ${max} ${what}`, { max });
}
