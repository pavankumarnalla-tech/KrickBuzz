import { PrismaClient } from '@prisma/client';
import { env } from './env.js';

function buildRuntimeDatasourceUrl(rawUrl) {
  if (!rawUrl) return undefined;
  try {
    const parsed = new URL(rawUrl);
    if (!parsed.searchParams.has('connect_timeout')) {
      parsed.searchParams.set('connect_timeout', '15');
    }
    if (!parsed.searchParams.has('pool_timeout')) {
      parsed.searchParams.set('pool_timeout', '15');
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

// Lazy singleton: PrismaClient does not open a DB connection until a query is executed.
const globalForPrisma = globalThis;
const runtimeUrl = buildRuntimeDatasourceUrl(env.databaseUrl);

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    ...(runtimeUrl ? { datasources: { db: { url: runtimeUrl } } } : {}),
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}
