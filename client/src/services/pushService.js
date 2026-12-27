import api from './api.js';
import {
  disableWicketNotifications as disableWicketNotificationsCore,
  enableWicketNotifications as enableWicketNotificationsCore,
  isWebPushSupported,
  urlBase64ToUint8Array,
} from '../utils/pushHelpers.js';

export { isWebPushSupported, urlBase64ToUint8Array };

export async function fetchVapidPublicKey() {
  const res = await api.get('/push/vapid-public-key');
  return res.data;
}

export async function fetchPushStatus(matchId = 'demo') {
  const res = await api.get(`/push/status?matchId=${encodeURIComponent(matchId)}`);
  return res.data;
}

export async function subscribePushNotifications(subscription, matchId = 'demo') {
  const res = await api.post('/push/subscribe', { matchId, subscription });
  return res.data;
}

export async function unsubscribePushNotifications(matchId = 'demo', endpoint = null) {
  const res = await api.post('/push/unsubscribe', { matchId, endpoint });
  return res.data;
}

export function enableWicketNotifications(options = {}) {
  return enableWicketNotificationsCore({
    getPublicKeyFn: fetchVapidPublicKey,
    subscribeApiFn: subscribePushNotifications,
    ...options,
  });
}

export function disableWicketNotifications(options = {}) {
  return disableWicketNotificationsCore({
    unsubscribeApiFn: unsubscribePushNotifications,
    ...options,
  });
}
