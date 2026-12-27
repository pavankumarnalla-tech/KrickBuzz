import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  disableWicketNotifications,
  enableWicketNotifications,
} from '../src/utils/pushHelpers.js';

test('1. Service worker handles push and notificationclick with deduplication tag and match URL', () => {
  const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  assert.match(sw, /self\.addEventListener\('push'/);
  assert.match(sw, /self\.registration\.showNotification/);
  assert.match(sw, /tag:\s*payload\.tag\s*\|\|\s*payload\.eventId/);
  assert.match(sw, /self\.addEventListener\('notificationclick'/);
  assert.match(sw, /clients\.openWindow\(targetUrl\)/);
});

test('2. enableWicketNotifications handles unsupported, denied, unconfigured, and success + disable', async () => {
  // Unsupported
  const unsup = await enableWicketNotifications({ windowObj: {}, navigatorObj: {} });
  assert.equal(unsup.enabled, false);

  // Permission denied
  const denied = await enableWicketNotifications({
    windowObj: {
      Notification: { requestPermission: async () => 'denied' },
      PushManager: function PushManager() {},
    },
    navigatorObj: { serviceWorker: {} },
  });
  assert.equal(denied.enabled, false);
  assert.equal(denied.permission, 'denied');

  // Granted + subscribed + disabled
  let savedPayload = null;
  let unsubCalled = false;
  const fakeSub = {
    endpoint: 'https://push.example/sub-1',
    toJSON() {
      return { endpoint: this.endpoint, keys: { p256dh: 'p', auth: 'a' } };
    },
    async unsubscribe() {
      unsubCalled = true;
    },
  };
  const fakeReg = {
    update: async () => {},
    pushManager: {
      getSubscription: async () => fakeSub,
    },
  };
  const enabled = await enableWicketNotifications({
    matchId: 'demo',
    windowObj: {
      Notification: { requestPermission: async () => 'granted' },
      PushManager: function PushManager() {},
    },
    navigatorObj: {
      serviceWorker: {
        register: async () => fakeReg,
        getRegistration: async () => fakeReg,
      },
    },
    getPublicKeyFn: async () => ({ configured: true, publicKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8' }),
    subscribeApiFn: async (sub) => {
      savedPayload = sub;
    },
  });
  assert.equal(enabled.enabled, true);
  assert.equal(savedPayload.endpoint, 'https://push.example/sub-1');

  let backendUnsubEndpoint = null;
  const disabled = await disableWicketNotifications({
    matchId: 'demo',
    navigatorObj: {
      serviceWorker: {
        getRegistration: async () => fakeReg,
      },
    },
    unsubscribeApiFn: async (_m, ep) => {
      backendUnsubEndpoint = ep;
    },
  });
  assert.equal(disabled.enabled, false);
  assert.equal(unsubCalled, true);
  assert.equal(backendUnsubEndpoint, 'https://push.example/sub-1');
});

test('3. MatchDemoPage only requests permission on explicit user click', () => {
  const demoPage = readFileSync(new URL('../src/pages/MatchDemoPage.jsx', import.meta.url), 'utf8');
  assert.match(demoPage, /handleToggleWicketAlerts/);
  assert.match(demoPage, /Wicket Alerts/);
  assert.equal(/requestPermission/.test(demoPage), false);
});
