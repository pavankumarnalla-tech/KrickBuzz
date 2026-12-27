import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import {
  DEFAULT_SCORECARD_MAX_AGE_MS,
  loadCachedScorecard,
  saveCachedScorecard,
} from '../src/utils/scorecardCache.js';
import { registerServiceWorker } from '../src/utils/registerServiceWorker.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    async get(key) {
      return map.get(key) || null;
    },
    async put(record) {
      map.set(record.matchId, record);
    },
    async delete(key) {
      map.delete(key);
    },
  };
}

test('1. Web App Manifest and index.html provide valid PWA installation metadata', () => {
  const manifestPath = new URL('../public/manifest.webmanifest', import.meta.url);
  const indexPath = new URL('../index.html', import.meta.url);

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const html = readFileSync(indexPath, 'utf8');

  assert.equal(manifest.name, 'Krikbuzz Live');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.theme_color);
  assert.ok(manifest.background_color);
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);
  assert.ok(manifest.icons.some((i) => i.sizes === '192x192'));
  assert.ok(manifest.icons.some((i) => i.sizes === '512x512'));

  for (const icon of manifest.icons) {
    const iconFile = new URL(`../public${icon.src}`, import.meta.url);
    assert.equal(existsSync(iconFile), true, `Missing icon ${icon.src}`);
  }

  assert.match(html, /rel="manifest"\s+href="\/manifest\.webmanifest"/);
  assert.match(html, /name="theme-color"/);
});

test('2. Service worker excludes /api and /ws and handles update/registration failures safely', async () => {
  const swCode = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  assert.match(swCode, /url\.pathname\.startsWith\('\/api\/'\)\s*\|\|\s*url\.pathname\.startsWith\('\/ws'\)/);
  assert.match(swCode, /request\.method !== 'GET'/);
  assert.match(swCode, /request\.mode === 'navigate'/);
  assert.match(swCode, /caches\.match\('\/index\.html'\)/);

  // Unsupported browser
  const unsupported = await registerServiceWorker({ navigatorObj: {} });
  assert.deepEqual(unsupported, { supported: false, registered: false });

  // Update failure is swallowed safely
  const updateFail = await registerServiceWorker({
    navigatorObj: {
      serviceWorker: {
        async register() {
          return {
            update: async () => {
              throw new Error('Offline update failed');
            },
          };
        },
      },
    },
  });
  assert.equal(updateFail.registered, true);

  // Registration failure returns gracefully without throwing
  const regFail = await registerServiceWorker({
    navigatorObj: {
      serviceWorker: {
        async register() {
          throw new Error('SW blocked');
        },
      },
    },
  });
  assert.equal(regFail.registered, false);
  assert.equal(regFail.error, 'SW blocked');
});

test('3. IndexedDB scorecard cache stores only public scorecard fields and handles hit, miss, expiry, and errors', async () => {
  const storage = createMemoryStorage();
  const t0 = 1_700_000_000_000;

  // Missing cache
  const miss = await loadCachedScorecard('demo', { storage, now: t0 });
  assert.deepEqual(miss, { status: 'miss', data: null, cachedAt: null });

  // Save snapshot including extra private fields that must NOT be persisted
  const saved = await saveCachedScorecard(
    'demo',
    {
      match: { id: 'demo', title: 'Demo Match', teamA: 'A', teamB: 'B', status: 'LIVE' },
      scoreboard: { runs: 42, wickets: 1, overs: '5.2', currentRunRate: 7.88 },
      currentActors: { striker: { name: 'Batter 1' } },
      balls: [{ seq: 1, runs: 4 }],
      token: 'secret-jwt',
      chatMessages: [{ text: 'private' }],
      predictions: [{ bucket: '0-5' }],
      askHistory: [{ text: 'secret question' }],
    },
    { storage, now: t0 }
  );
  assert.equal(saved, true);

  const rawStored = await storage.get('demo');
  assert.equal('token' in rawStored, false);
  assert.equal('chatMessages' in rawStored, false);
  assert.equal('predictions' in rawStored, false);
  assert.equal('askHistory' in rawStored, false);

  // Fresh cache hit
  const hit = await loadCachedScorecard('demo', { storage, now: t0 + 1000 });
  assert.equal(hit.status, 'hit');
  assert.equal(hit.cachedAt, t0);
  assert.equal(hit.data.scoreboard.runs, 42);

  // Expired cache returns 'expired' and cleans up record
  const expired = await loadCachedScorecard('demo', {
    storage,
    now: t0 + DEFAULT_SCORECARD_MAX_AGE_MS + 1,
  });
  assert.equal(expired.status, 'expired');
  assert.equal(expired.data, null);
  assert.equal(await storage.get('demo'), null);

  // Storage failure degrades gracefully to miss
  const brokenStorage = {
    async get() {
      throw new Error('IDB corrupted');
    },
    async put() {
      throw new Error('IDB quota exceeded');
    },
    async delete() {},
  };
  assert.equal(await saveCachedScorecard('demo', { match: { id: 'demo' }, scoreboard: {} }, { storage: brokenStorage }), false);
  assert.deepEqual(await loadCachedScorecard('demo', { storage: brokenStorage }), {
    status: 'miss',
    data: null,
    cachedAt: null,
  });
});

test('4. MatchDemoPage displays offline stale indicator, never marks cached data LIVE, and refreshes on online', () => {
  const demoPage = readFileSync(new URL('../src/pages/MatchDemoPage.jsx', import.meta.url), 'utf8');
  assert.match(demoPage, /Offline — Showing last updated score/);
  assert.match(demoPage, /label:\s*'OFFLINE'/);
  assert.match(demoPage, /!isOfflineFallback\s*&&\s*isOnline/);
  assert.match(demoPage, /window\.addEventListener\('online',\s*handleOnline\)/);
  assert.match(demoPage, /loadCachedScorecard\('demo'\)/);
  assert.match(demoPage, /saveCachedScorecard\('demo'/);
});
