-- CreateTable
CREATE TABLE "ExternalMatchSnapshot" (
    "id" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'Highlightly',
    "fingerprint" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "observedAt" TIMESTAMP(3) NOT NULL,
    "releaseAt" TIMESTAMP(3) NOT NULL,
    "publishedAt" TIMESTAMP(3),
    "leaseOwner" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "payloadJson" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalMatchSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ExternalMatchSnapshot_provider_externalId_fingerprint_key" ON "ExternalMatchSnapshot"("provider", "externalId", "fingerprint");

-- CreateIndex
CREATE INDEX "ExternalMatchSnapshot_provider_externalId_status_observedAt_idx" ON "ExternalMatchSnapshot"("provider", "externalId", "status", "observedAt");

-- CreateIndex
CREATE INDEX "ExternalMatchSnapshot_status_releaseAt_idx" ON "ExternalMatchSnapshot"("status", "releaseAt");
