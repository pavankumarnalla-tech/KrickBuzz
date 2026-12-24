-- AlterTable
ALTER TABLE "Ball" ADD COLUMN     "bowlerId" TEXT,
ADD COLUMN     "dismissedPlayerId" TEXT,
ADD COLUMN     "nonStrikerId" TEXT,
ADD COLUMN     "strikerId" TEXT;

-- CreateTable
CREATE TABLE "Player" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "teamName" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "battingOrder" INTEGER NOT NULL,
    "isFictional" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Player_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Player_matchId_teamName_battingOrder_idx" ON "Player"("matchId", "teamName", "battingOrder");

-- AddForeignKey
ALTER TABLE "Player" ADD CONSTRAINT "Player_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;
