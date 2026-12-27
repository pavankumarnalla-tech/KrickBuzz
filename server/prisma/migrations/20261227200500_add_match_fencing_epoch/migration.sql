-- AlterTable
ALTER TABLE "Match" ADD COLUMN "simulatorEpoch" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "simulatorOwner" TEXT;
