-- AlterTable
ALTER TABLE "Ball" ADD COLUMN "cycleNumber" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "Prediction" ADD COLUMN "cycleNumber" INTEGER NOT NULL DEFAULT 1;

-- DropIndex
DROP INDEX "Prediction_matchId_userId_innings_over_key";

-- CreateIndex
CREATE INDEX "Ball_matchId_cycleNumber_innings_over_idx" ON "Ball"("matchId", "cycleNumber", "innings", "over");

-- CreateIndex
CREATE UNIQUE INDEX "Prediction_matchId_userId_cycleNumber_innings_over_key" ON "Prediction"("matchId", "userId", "cycleNumber", "innings", "over");
