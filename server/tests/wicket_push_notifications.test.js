import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/config/prisma.js';
import { claimSimulatorEpoch, createBall } from '../src/services/ball.service.js';
import {
  resetPushSender,
  sendWicketPushNotifications,
  setPushSender,
} from '../src/services/push.service.js';
import {
  startDemoSimulator,
  stopDemoSimulator,
  tickDemoSimulator,
} from '../src/engine/matchSimulator.js';

let httpServer;
let baseUrl;
const createdUserIds = [];
const createdMatchIds = [];

async function createUser(name) {
  const user = await prisma.user.create({
    data: {
      name,
      email: `push-test-${Date.now()}-${Math.floor(Math.random() * 10000)}@krikbuzz.test`,
      passwordHash: 'not-used',
      role: 'USER',
    },
  });
  createdUserIds.push(user.id);
  const token = jwt.sign({ sub: user.id, role: user.role }, env.jwtSecret, { expiresIn: '1h' });
  return { user, token };
}

async function createMatch(prefix) {
  const id = `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  createdMatchIds.push(id);
  await prisma.match.create({
    data: {
      id,
      title: `Push ${prefix}`,
      teamA: 'Southern Strikers',
      teamB: 'Northern Capitals',
      status: 'LIVE',
    },
  });
  return id;
}

test.before(async () => {
  await new Promise((resolve) => {
    httpServer = app.listen(0, () => {
      const { port } = httpServer.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

test.after(async () => {
  stopDemoSimulator();
  resetPushSender();
  if (createdMatchIds.length > 0) {
    await prisma.wicketPushLog.deleteMany({ where: { matchId: { in: createdMatchIds } } });
    await prisma.match.deleteMany({ where: { id: { in: createdMatchIds } } });
  }
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await prisma.$disconnect();
  if (httpServer) {
    await new Promise((resolve) => httpServer.close(resolve));
  }
});

test('1. Push endpoints enforce auth, never leak private VAPID key, and manage user subscriptions', async () => {
  const prevPub = env.vapidPublicKey;
  const prevPriv = env.vapidPrivateKey;
  env.vapidPublicKey = 'test-public-vapid-key';
  env.vapidPrivateKey = 'super-secret-private-vapid-key';

  try {
    const keyRes = await fetch(`${baseUrl}/api/push/vapid-public-key`);
    assert.equal(keyRes.status, 200);
    const keyBody = await keyRes.json();
    assert.equal(keyBody.configured, true);
    assert.equal(keyBody.publicKey, 'test-public-vapid-key');
    assert.equal(JSON.stringify(keyBody).includes('super-secret-private-vapid-key'), false);

    // Unauthenticated subscribe/status/unsubscribe -> 401
    const unauthSub = await fetch(`${baseUrl}/api/push/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription: { endpoint: 'https://push.example/1', keys: { p256dh: 'a', auth: 'b' } } }),
    });
    assert.equal(unauthSub.status, 401);

    const { token } = await createUser('Push Fan');
    const matchId = await createMatch('sub-flow');
    const endpoint = `https://push.example/${Date.now()}`;

    // Invalid subscription -> 400
    const badRes = await fetch(`${baseUrl}/api/push/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ matchId, subscription: {} }),
    });
    assert.equal(badRes.status, 400);

    // Valid subscribe -> 201
    const subRes = await fetch(`${baseUrl}/api/push/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        matchId,
        subscription: { endpoint, keys: { p256dh: 'p256dh-key', auth: 'auth-key' } },
      }),
    });
    assert.equal(subRes.status, 201);

    const statusOn = await fetch(`${baseUrl}/api/push/status?matchId=${matchId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal((await statusOn.json()).enabled, true);

    // Unsubscribe -> 200 and disabled
    const unsubRes = await fetch(`${baseUrl}/api/push/unsubscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ matchId, endpoint }),
    });
    assert.equal(unsubRes.status, 200);

    const statusOff = await fetch(`${baseUrl}/api/push/status?matchId=${matchId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal((await statusOff.json()).enabled, false);
  } finally {
    env.vapidPublicKey = prevPub;
    env.vapidPrivateKey = prevPriv;
  }
});

test('2. Wicket push includes match/batter/score, prevents duplicates, and removes expired (410) subscriptions', async () => {
  const { user, token } = await createUser('Wicket Fan');
  const matchId = await createMatch('wicket-dispatch');

  const activeEndpoint = `https://push.example/active-${Date.now()}`;
  const expiredEndpoint = `https://push.example/expired-${Date.now()}`;

  await prisma.pushSubscription.createMany({
    data: [
      { userId: user.id, matchId, endpoint: activeEndpoint, p256dh: 'k1', auth: 'a1', enabled: true },
      { userId: user.id, matchId, endpoint: expiredEndpoint, p256dh: 'k2', auth: 'a2', enabled: true },
    ],
  });

  const ball = await createBall({
    matchId,
    cycleNumber: 1,
    innings: 1,
    seq: 1,
    over: 0,
    ballNumber: 1,
    runs: 0,
    isWicket: true,
    isLegal: true,
  });

  const delivered = [];
  setPushSender(async (sub, payloadStr) => {
    if (sub.endpoint === expiredEndpoint) {
      const err = new Error('Gone');
      err.statusCode = 410;
      throw err;
    }
    delivered.push({ endpoint: sub.endpoint, payload: JSON.parse(payloadStr) });
  });

  const [r1, r2] = await Promise.all([
    sendWicketPushNotifications(
      ball,
      { runs: 24, wickets: 2, legalBalls: 13, config: { ballsPerOver: 6 } },
      { match: { id: matchId, title: 'Demo Championship' }, dismissedPlayerName: 'Aarav Rao (Demo)' }
    ),
    sendWicketPushNotifications(
      ball,
      { runs: 24, wickets: 2, legalBalls: 13, config: { ballsPerOver: 6 } },
      { match: { id: matchId, title: 'Demo Championship' }, dismissedPlayerName: 'Aarav Rao (Demo)' }
    ),
  ]);

  // Only 1 dispatch happened across concurrent calls; expired 410 subscription removed
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].payload.eventId, `wicket:${ball.id}`);
  assert.match(delivered[0].payload.title, /Demo Championship/);
  assert.match(delivered[0].payload.body, /Aarav Rao \(Demo\)/);
  assert.match(delivered[0].payload.body, /24\/2 \(2\.1 ov\)/);
  assert.equal(delivered[0].payload.url, `/match/${matchId}`);

  const totalDispatches = r1.sent + r2.sent;
  assert.equal(totalDispatches, 1);

  const remainingSubs = await prisma.pushSubscription.findMany({ where: { matchId } });
  assert.equal(remainingSubs.length, 1);
  assert.equal(remainingSubs[0].endpoint, activeEndpoint);
});

test('3. Unpersisted/rejected simulator ticks never send wicket push notifications', async () => {
  const { user } = await createUser('Stale Tick Fan');
  const matchId = await createMatch('stale-wicket');
  await prisma.pushSubscription.create({
    data: {
      userId: user.id,
      matchId,
      endpoint: `https://push.example/stale-${Date.now()}`,
      p256dh: 'k1',
      auth: 'a1',
      enabled: true,
    },
  });

  let pushCalls = 0;
  setPushSender(async () => {
    pushCalls += 1;
  });

  await startDemoSimulator({ matchId, intervalMs: 60000, useDistributedLock: false });
  // Invalidate fencing epoch before tick
  await claimSimulatorEpoch(matchId, 'remote-owner');

  const tick = await tickDemoSimulator();
  assert.equal(tick, null);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(pushCalls, 0);
});
