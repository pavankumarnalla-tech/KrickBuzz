-- CreateTable
CREATE TABLE "ExternalApiCache" (
    "cacheKey" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExternalApiCache_pkey" PRIMARY KEY ("cacheKey")
);

-- CreateTable
CREATE TABLE "ExternalApiQuota" (
    "keyName" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "dailyLimit" INTEGER NOT NULL DEFAULT 100,
    "remaining" INTEGER NOT NULL DEFAULT 100,
    "requestsMade" INTEGER NOT NULL DEFAULT 0,
    "resetDate" TEXT NOT NULL,
    "lastUsedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExternalApiQuota_pkey" PRIMARY KEY ("keyName")
);

-- CreateIndex
CREATE INDEX "ExternalApiCache_provider_expiresAt_idx" ON "ExternalApiCache"("provider", "expiresAt");
