import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import {
  startDemoSimulator,
  stopDemoSimulator,
  tickDemoSimulator,
} from '../src/engine/matchSimulator.js';
import {
  closeWebSocketServer,
  getSubscriberCount,
  initWebSocketServer,
} from '../src/ws/wsServer.js';
import {
  applyBallToScoreboard,
  mergeBallsDeduplicated,
} from '../../client/src/utils/scoreboard.js';

let httpServer;
let baseUrl;
let wsBaseUrl;

test.before(async () => {
  await new Promise((resolve) => {
    httpServer = app.listen(0, () => {
      const { port } = httpServer.address();
      baseUrl = `http://127.0.0.1:${port}`;
      wsBaseUrl = `ws://127.0.0.1:${port}`;
      resolve();
    });
  });
  initWebSocketServer(httpServer);
});

test.after(async () => {
  stopDemoSimulator();
  await closeWebSocketServer();
  await prisma.$disconnect();
  if (httpServer) {
    await new Promise((resolve) => httpServer.close(resolve));
  }
});

test('GET /api/matches/demo returns Supabase-backed match, scoreboard, and balls; unknown returns 404', async () => {
  const res = await fetch(`${baseUrl}/api/matches/demo`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.match.id, 'demo');
  assert.ok(typeof body.scoreboard.runs === 'number');
  assert.ok(typeof body.scoreboard.overs === 'string');
  assert.ok(Array.isArray(body.balls));

  const missingRes = await fetch(`${baseUrl}/api/matches/does-not-exist-999`);
  assert.equal(missingRes.status, 404);
});

test('Multiple frontend clients stay consistent over REST snapshot + live WebSocket updates', async () => {
  await startDemoSimulator({ intervalMs: 60000 });

  // Two independent clients fetch initial snapshot
  const [snap1, snap2] = await Promise.all([
    fetch(`${baseUrl}/api/matches/demo`).then((r) => r.json()),
    fetch(`${baseUrl}/api/matches/demo`).then((r) => r.json()),
  ]);

  let board1 = snap1.scoreboard;
  let feed1 = mergeBallsDeduplicated([], snap1.balls);
  let board2 = snap2.scoreboard;
  let feed2 = mergeBallsDeduplicated([], snap2.balls);

  const connectClient = (since) =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=demo&since=${since}`);
      ws.once('open', () => resolve(ws));
      ws.once('error', reject);
    });

  const [ws1, ws2] = await Promise.all([
    connectClient(board1.lastSeq),
    connectClient(board2.lastSeq),
  ]);

  const waitSub = Date.now();
  while (getSubscriberCount('demo') < 2 && Date.now() - waitSub < 5000) {
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.equal(getSubscriberCount('demo'), 2);

  const p1 = new Promise((resolve) => {
    ws1.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ball') {
        board1 = applyBallToScoreboard(board1, msg);
        feed1 = mergeBallsDeduplicated(feed1, [msg]);
        resolve(msg);
      }
    });
  });

  const p2 = new Promise((resolve) => {
    ws2.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ball') {
        board2 = applyBallToScoreboard(board2, msg);
        feed2 = mergeBallsDeduplicated(feed2, [msg]);
        resolve(msg);
      }
    });
  });

  const tick = await tickDemoSimulator();
  assert.ok(tick);

  await Promise.all([p1, p2]);

  assert.equal(board1.lastSeq, tick.ball.seq);
  assert.equal(board2.lastSeq, tick.ball.seq);
  assert.equal(board1.runs, board2.runs);
  assert.equal(board1.wickets, board2.wickets);
  assert.equal(board1.overs, board2.overs);
  assert.equal(board1.innings, board2.innings);
  assert.equal(feed1.length, feed2.length);

  ws1.close();
  ws2.close();
  stopDemoSimulator();
});
