import http from 'node:http';
import app from '../../src/app.js';
import { prisma } from '../../src/config/prisma.js';
import { closeWebSocketServer, getSubscriberCount, initWebSocketServer, broadcastBall } from '../../src/ws/wsServer.js';
import {
  getSimulatorState,
  startDemoSimulator,
  stopDemoSimulator,
} from '../../src/engine/matchSimulator.js';
import { getRedisStatus, isRedisConfigured } from '../../src/services/redis.service.js';

const server = http.createServer(app);
initWebSocketServer(server);
if (isRedisConfigured()) {
  const t0 = Date.now();
  while (
    (getRedisStatus().pubStatus !== 'ready' || getRedisStatus().subStatus !== 'ready') &&
    Date.now() - t0 < 5000
  ) {
    await new Promise((r) => setTimeout(r, 25));
  }
}

await new Promise((resolve) => {
  server.listen(0, '127.0.0.1', resolve);
});

const { port } = server.address();

process.on('message', async (msg) => {
  if (msg?.cmd === 'start_sim') {
    await startDemoSimulator({
      matchId: msg.matchId,
      intervalMs: msg.intervalMs ?? 250,
      lockTtlMs: msg.lockTtlMs ?? 1200,
      useDistributedLock: true,
    });
    process.send?.({ type: 'sim_started', state: getSimulatorState(), redis: getRedisStatus() });
  } else if (msg?.cmd === 'get_sim_state') {
    process.send?.({ type: 'sim_state', state: getSimulatorState(), redis: getRedisStatus() });
  } else if (msg?.cmd === 'get_sub_count') {
    process.send?.({ type: 'sub_count', count: getSubscriberCount(msg.matchId) });
  } else if (msg?.cmd === 'broadcast_ball') {
    broadcastBall(msg.ball, msg.currentActors ?? null);
    process.send?.({ type: 'broadcast_done' });
  } else if (msg?.cmd === 'stop') {
    stopDemoSimulator();
    await closeWebSocketServer();
    await prisma.$disconnect();
    server.close(() => process.exit(0));
  }
});

process.send?.({ type: 'ready', port, redis: getRedisStatus() });
