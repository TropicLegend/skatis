-- Stand eines Turniers: Jede Aenderung ueber die API erhoeht den Wert. Berechnete
-- Ranglisten und Statistiken werden mit ihm gemerkt und gelten, bis er sich aendert
-- (siehe `src/lib/tournament-change.ts`).
ALTER TABLE "tournaments" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0;
