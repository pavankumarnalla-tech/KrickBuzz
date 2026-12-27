import { createRequire } from 'node:module';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { formatOvers } from '../engine/matchEngine.js';
import { getMatchById } from './ball.service.js';

const require = createRequire(import.meta.url);
const webpush = require('web-push');

let customPushSender = null;
let vapidConfiguredFor = null;

export function setPushSender(fn) {
  customPushSender = typeof fn === 'function' ? fn : null;
}

export function resetPushSender() {
  customPushSender = null;
}

export function isPushConfigured() {
  return Boolean(env.vapidPublicKey && env.vapidPrivateKey);
}

export function getPublicVapidKey() {
  return isPushConfigured() ? env.vapidPublicKey : null;
}

function ensureVapidDetails() {
  if (!isPushConfigured()) return false;
  const sig = `${env.vapidSubject}|${env.vapidPublicKey}|${env.vapidPrivateKey}`;
  if (vapidConfiguredFor !== sig) {
    webpush.setVapidDetails(env.vapidSubject, env.vapidPublicKey, env.vapidPrivateKey);
    vapidConfiguredFor = sig;
  }
  return true;
}

async function deliverPush(subscriptionRecord, payloadString) {
  const pushSub = {
    endpoint: subscriptionRecord.endpoint,
    keys: {
      p256dh: subscriptionRecord.p256dh,
      auth: subscriptionRecord.auth,
    },
  };

  if (customPushSender) {
    return customPushSender(pushSub, payloadString);
  }

  ensureVapidDetails();
  return webpush.sendNotification(pushSub, payloadString);
}

export async function saveUserPushSubscription({ userId, matchId = 'demo', subscription }) {
  const endpoint = subscription?.endpoint;
  const p256dh = subscription?.keys?.p256dh;
  const auth = subscription?.keys?.auth;

  if (
    typeof endpoint !== 'string' ||
    !endpoint.trim() ||
    typeof p256dh !== 'string' ||
    !p256dh.trim() ||
    typeof auth !== 'string' ||
    !auth.trim()
  ) {
    const err = new Error('Valid Web Push subscription (endpoint and keys) is required.');
    err.statusCode = 400;
    throw err;
  }

  return prisma.pushSubscription.upsert({
    where: { endpoint: endpoint.trim() },
    create: {
      userId,
      matchId,
      endpoint: endpoint.trim(),
      p256dh: p256dh.trim(),
      auth: auth.trim(),
      enabled: true,
    },
    update: {
      userId,
      matchId,
      p256dh: p256dh.trim(),
      auth: auth.trim(),
      enabled: true,
    },
    select: {
      id: true,
      matchId: true,
      enabled: true,
      createdAt: true,
      updatedAt: true,
    },
  });
}

export async function disableUserPushSubscription({ userId, matchId = 'demo', endpoint = null }) {
  const where = endpoint
    ? { userId, matchId, endpoint }
    : { userId, matchId };

  const result = await prisma.pushSubscription.updateMany({
    where,
    data: { enabled: false },
  });

  return { disabledCount: result.count };
}

export async function getUserPushStatus({ userId, matchId = 'demo' }) {
  const count = await prisma.pushSubscription.count({
    where: { userId, matchId, enabled: true },
  });
  return {
    configured: isPushConfigured(),
    enabled: count > 0,
    subscriptionCount: count,
  };
}

export function buildWicketNotificationPayload({
  match,
  ball,
  state,
  dismissedPlayerName = null,
}) {
  const eventId = `wicket:${ball.id}`;
  const matchName = match?.title || `Match ${ball.matchId}`;
  const overs = state
    ? formatOvers(state.legalBalls, state.config?.ballsPerOver ?? 6)
    : `${ball.over}.${ball.ballNumber}`;
  const scoreText = state ? `${state.runs}/${state.wickets} (${overs} ov)` : null;

  const parts = [];
  if (dismissedPlayerName) {
    parts.push(`${dismissedPlayerName} is OUT!`);
  } else {
    parts.push('Wicket fallen!');
  }
  if (scoreText) {
    parts.push(`Score: ${scoreText}`);
  }

  return {
    eventId,
    tag: eventId,
    title: `WICKET! ${matchName}`,
    body: parts.join(' • '),
    url: `/match/${ball.matchId}`,
    matchId: ball.matchId,
    ballId: ball.id,
    seq: ball.seq,
  };
}

/**
 * Sends Web Push notifications for a persisted wicket delivery.
 * Enforces DB-level idempotency via WicketPushLog.eventId and cleans up expired (404/410) subscriptions.
 * Never throws so it cannot disrupt the simulator or WebSocket broadcasts.
 */
export async function sendWicketPushNotifications(
  ball,
  state,
  { match = null, dismissedPlayerName = null } = {}
) {
  if (!ball?.id || !ball?.isWicket) {
    return { sent: 0, expiredRemoved: 0, skipped: true };
  }

  if (!customPushSender && !isPushConfigured()) {
    return { sent: 0, expiredRemoved: 0, skipped: true, reason: 'not_configured' };
  }

  const eventId = `wicket:${ball.id}`;

  try {
    try {
      await prisma.wicketPushLog.create({
        data: {
          eventId,
          matchId: ball.matchId,
          ballId: ball.id,
        },
      });
    } catch (logErr) {
      if (logErr?.code === 'P2002') {
        return { sent: 0, expiredRemoved: 0, deduplicated: true };
      }
      throw logErr;
    }

    const subscriptions = await prisma.pushSubscription.findMany({
      where: { matchId: ball.matchId, enabled: true },
    });
    if (subscriptions.length === 0) {
      return { sent: 0, expiredRemoved: 0 };
    }

    const resolvedMatch = match || (await getMatchById(ball.matchId));
    const payload = buildWicketNotificationPayload({
      match: resolvedMatch,
      ball,
      state,
      dismissedPlayerName,
    });
    const payloadString = JSON.stringify(payload);

    let sent = 0;
    let expiredRemoved = 0;

    await Promise.allSettled(
      subscriptions.map(async (sub) => {
        try {
          await deliverPush(sub, payloadString);
          sent += 1;
        } catch (err) {
          const status = err?.statusCode;
          if (status === 404 || status === 410) {
            await prisma.pushSubscription.deleteMany({ where: { id: sub.id } }).catch(() => {});
            expiredRemoved += 1;
          } else {
            console.warn(
              `[Push] Failed delivering wicket push to subscription ${sub.id}:`,
              err?.message || err
            );
          }
        }
      })
    );

    return { sent, expiredRemoved, eventId };
  } catch (err) {
    console.warn('[Push] Wicket notification dispatch failed safely:', err?.message || err);
    return { sent: 0, expiredRemoved: 0, error: err?.message || 'Push failed' };
  }
}
