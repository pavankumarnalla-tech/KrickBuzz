import app from './app.js';
import { env } from './config/env.js';
import { prisma } from './config/prisma.js';
import { startDemoSimulator, stopDemoSimulator } from './engine/matchSimulator.js';
import { initAiModeration } from './services/moderation.service.js';
import { closeWebSocketServer, initWebSocketServer } from './ws/wsServer.js';

const server = app.listen(env.port, () => {
  console.log(`Krikbuzz Live server listening on http://localhost:${env.port} (${env.nodeEnv})`);
  initAiModeration();
  startDemoSimulator({ intervalMs: 3000 });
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
