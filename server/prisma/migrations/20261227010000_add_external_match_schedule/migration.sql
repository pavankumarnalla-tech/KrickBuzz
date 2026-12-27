-- CreateTable
CREATE TABLE "ExternalMatchSchedule" (
    "externalId" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'Highlightly',
    "format" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "startTime" TIMESTAMP(3),
    "nextPollAt" TIMESTAMP(3),
    "lastPolledAt" TIMESTAMP(3),
    "lastUpdatedAt" TIMESTAMP(3),
    "leaseOwner" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "consecutiveErrors" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExternalMatchSchedule_pkey" PRIMARY KEY ("externalId")
);

-- CreateIndex
CREATE INDEX "ExternalMatchSchedule_provider_status_nextPollAt_idx" ON "ExternalMatchSchedule"("provider", "status", "nextPollAt");

-- CreateIndex
CREATE INDEX "ExternalMatchSchedule_leaseExpiresAt_idx" ON "ExternalMatchSchedule"("leaseExpiresAt");
