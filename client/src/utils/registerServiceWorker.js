export async function registerServiceWorker({
  swUrl = '/sw.js',
  navigatorObj = typeof navigator !== 'undefined' ? navigator : null,
} = {}) {
  if (!navigatorObj || !('serviceWorker' in navigatorObj)) {
    return { supported: false, registered: false };
  }

  try {
    const registration = await navigatorObj.serviceWorker.register(swUrl);
    if (typeof registration?.update === 'function') {
      registration.update().catch(() => {
        // Ignore background update check failures when offline
      });
    }
    return { supported: true, registered: true, registration };
  } catch (err) {
    return {
      supported: true,
      registered: false,
      error: err?.message || 'Service worker registration failed.',
    };
  }
}
