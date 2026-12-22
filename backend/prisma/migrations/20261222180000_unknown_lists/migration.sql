-- AlterTable
ALTER TABLE "tournaments" ADD COLUMN     "unknownListsEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "unknown_list_entries" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "matchday" DATE NOT NULL,
    "points" DOUBLE PRECISION NOT NULL,
    "games" INTEGER NOT NULL,
    "note" VARCHAR(200),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "unknown_list_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "unknown_list_entries_tournamentId_matchday_idx" ON "unknown_list_entries"("tournamentId", "matchday");

-- CreateIndex
CREATE INDEX "unknown_list_entries_playerId_idx" ON "unknown_list_entries"("playerId");

-- AddForeignKey
ALTER TABLE "unknown_list_entries" ADD CONSTRAINT "unknown_list_entries_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "tournaments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unknown_list_entries" ADD CONSTRAINT "unknown_list_entries_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "players"("id") ON DELETE CASCADE ON UPDATE CASCADE;

