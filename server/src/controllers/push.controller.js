import { asyncHandler } from '../utils/asyncHandler.js';
import {
  disableUserPushSubscription,
  getPublicVapidKey,
  getUserPushStatus,
  isPushConfigured,
  saveUserPushSubscription,
} from '../services/push.service.js';

export const getVapidPublicKey = asyncHandler(async (_req, res) => {
  return res.status(200).json({
    configured: isPushConfigured(),
    publicKey: getPublicVapidKey(),
  });
});

export const getPushStatus = asyncHandler(async (req, res) => {
  const matchId = typeof req.query.matchId === 'string' && req.query.matchId.trim()
    ? req.query.matchId.trim()
    : 'demo';
  const status = await getUserPushStatus({
    userId: req.user.id,
    matchId,
  });
  return res.status(200).json(status);
});

export const subscribePush = asyncHandler(async (req, res) => {
  const { subscription, matchId = 'demo' } = req.body ?? {};
  const saved = await saveUserPushSubscription({
    userId: req.user.id,
    matchId: typeof matchId === 'string' && matchId.trim() ? matchId.trim() : 'demo',
    subscription,
  });
  return res.status(201).json({
    subscribed: true,
    subscription: saved,
  });
});

export const unsubscribePush = asyncHandler(async (req, res) => {
  const { matchId = 'demo', endpoint = null } = req.body ?? {};
  const result = await disableUserPushSubscription({
    userId: req.user.id,
    matchId: typeof matchId === 'string' && matchId.trim() ? matchId.trim() : 'demo',
    endpoint: typeof endpoint === 'string' && endpoint.trim() ? endpoint.trim() : null,
  });
  return res.status(200).json({
    subscribed: false,
    ...result,
  });
});
