import { registerServiceWorker } from './registerServiceWorker.js';

export function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isWebPushSupported({
  windowObj = typeof window !== 'undefined' ? window : null,
  navigatorObj = typeof navigator !== 'undefined' ? navigator : null,
} = {}) {
  return Boolean(
    windowObj &&
      'Notification' in windowObj &&
      navigatorObj &&
      'serviceWorker' in navigatorObj &&
      'PushManager' in windowObj
  );
}

/**
 * Requests notification permission ONLY when invoked by explicit user action,
 * subscribes via ServiceWorkerRegistration.pushManager, and saves to backend.
 */
export async function enableWicketNotifications({
  matchId = 'demo',
  windowObj = typeof window !== 'undefined' ? window : null,
  navigatorObj = typeof navigator !== 'undefined' ? navigator : null,
  getPublicKeyFn,
  subscribeApiFn,
} = {}) {
  if (!isWebPushSupported({ windowObj, navigatorObj })) {
    return {
      enabled: false,
      reason: 'Push notifications are not supported in this browser.',
    };
  }

  const permission = await windowObj.Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      enabled: false,
      permission,
      reason:
        permission === 'denied'
          ? 'Notification permission was denied. Enable notifications in browser settings.'
          : 'Notification permission was dismissed.',
    };
  }

  const keyInfo = await getPublicKeyFn();
  if (!keyInfo?.configured || !keyInfo?.publicKey) {
    return {
      enabled: false,
      reason: 'Wicket push notifications are not configured on the server.',
    };
  }

  const regResult = await registerServiceWorker({ navigatorObj });
  if (!regResult.registered) {
    return {
      enabled: false,
      reason: regResult.error || 'Could not register service worker.',
    };
  }

  const registration =
    regResult.registration || (await navigatorObj.serviceWorker.ready);
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(keyInfo.publicKey),
    });
  }

  const subJson = typeof subscription.toJSON === 'function' ? subscription.toJSON() : subscription;
  await subscribeApiFn(subJson, matchId);

  return { enabled: true, permission: 'granted', subscription: subJson };
}

export async function disableWicketNotifications({
  matchId = 'demo',
  navigatorObj = typeof navigator !== 'undefined' ? navigator : null,
  unsubscribeApiFn,
} = {}) {
  let endpoint = null;
  try {
    if (navigatorObj && 'serviceWorker' in navigatorObj) {
      const registration = await navigatorObj.serviceWorker.getRegistration();
      const subscription = await registration?.pushManager?.getSubscription();
      if (subscription) {
        endpoint = subscription.endpoint || null;
        await subscription.unsubscribe().catch(() => {});
      }
    }
  } catch {
    // Proceed to backend unsubscribe
  }

  await unsubscribeApiFn(matchId, endpoint);
  return { enabled: false };
}
