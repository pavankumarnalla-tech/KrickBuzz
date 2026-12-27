-- AlterTable
ALTER TABLE "Match" ADD COLUMN     "externalId" TEXT,
ADD COLUMN     "isSimulated" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'SIMULATOR';

-- CreateIndex
CREATE UNIQUE INDEX "Match_source_externalId_key" ON "Match"("source", "externalId");
