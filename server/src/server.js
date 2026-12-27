import app from './app.js';
import { env } from './config/env.js';
import { prisma } from './config/prisma.js';
import { startConfiguredDemoSimulator, stopDemoSimulator } from './engine/matchSimulator.js';
import { initAiModeration } from './services/moderation.service.js';
import { closeWebSocketServer, initWebSocketServer } from './ws/wsServer.js';

async function warmPrismaConnection() {
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch (err) {
    console.warn('[Startup] Prisma warmup failed (will retry lazily on first query):', err.message);
  }
}

const server = app.listen(env.port, () => {
  console.log(`Krikbuzz Live server listening on http://localhost:${env.port} (${env.nodeEnv})`);
  warmPrismaConnection();
  initAiModeration();
  startConfiguredDemoSimulator({ intervalMs: 3000 });
});

initWebSocketServer(server);

const shutdown = async (signal) => {
  console.log(`Received ${signal}, shutting down gracefully...`);
  stopDemoSimulator();
  await closeWebSocketServer();
  await prisma.$disconnect();
  server.close(() => {
    process.exit(0);
  });
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
