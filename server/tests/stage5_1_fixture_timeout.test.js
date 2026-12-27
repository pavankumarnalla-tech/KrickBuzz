import test from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../src/config/prisma.js';
import {
  getRealFixtures,
  resetHighlightlyInflight,
  resetHighlightlyTransport,
  setHighlightlyTransport,
} from '../src/services/highlightly.service.js';

const CACHE_KEY_STALE = 'highlightly:fixtures:date=2099-01-01&limit=50';
const CACHE_KEY_CONC = 'highlightly:fixtures:date=2099-01-02&limit=50';
const CACHE_KEY_NOCACHE = 'highlightly:fixtures:date=2099-01-03&limit=50';

test.before(async () => {
  await prisma.externalApiCache.deleteMany({
    where: { cacheKey: { in: [CACHE_KEY_STALE, CACHE_KEY_CONC, CACHE_KEY_NOCACHE] } },
  });
});

test.after(async () => {
  resetHighlightlyTransport();
  resetHighlightlyInflight();
  await prisma.externalApiCache.deleteMany({
    where: { cacheKey: { in: [CACHE_KEY_STALE, CACHE_KEY_CONC, CACHE_KEY_NOCACHE] } },
  });
});

test('1. Stale fixture cache is returned on Highlightly timeout with stale=true', async () => {
  const expiredAt = new Date(Date.now() - 60000);
  const fetchedAt = new Date(Date.now() - 3600000);

  await prisma.externalApiCache.create({
    data: {
      cacheKey: CACHE_KEY_STALE,
      provider: 'Highlightly',
      fetchedAt,
      expiresAt: expiredAt,
      data: [{ id: '9001', format: 'TEST', homeTeam: { name: 'A' }, awayTeam: { name: 'B' } }],
    },
  });

  setHighlightlyTransport(async () => {
    const err = new Error('Highlightly API request timed out.');
    err.statusCode = 504;
    err.code = 'HIGHLIGHTLY_TIMEOUT';
    throw err;
  });

  const res = await getRealFixtures({ date: '2099-01-01', limit: 50 });
  assert.equal(res.cached, true);
  assert.equal(res.stale, true);
  assert.ok(res.staleReason);
  assert.equal(res.fixtures.length, 1);
  assert.equal(res.fixtures[0].id, '9001');
});

test('2. Concurrent fixture requests for the same date share one in-flight Highlightly call', async () => {
  let providerCalls = 0;
  setHighlightlyTransport(async () => {
    providerCalls += 1;
    await new Promise((r) => setTimeout(r, 80));
    return {
      status: 200,
      headers: {},
      body: {
        data: [{ id: '9002', format: 'ODI', homeTeam: { name: 'X' }, awayTeam: { name: 'Y' } }],
      },
    };
  });

  const [r1, r2, r3] = await Promise.all([
    getRealFixtures({ date: '2099-01-02', limit: 50 }),
    getRealFixtures({ date: '2099-01-02', limit: 50 }),
    getRealFixtures({ date: '2099-01-02', limit: 50 }),
  ]);

  assert.equal(providerCalls, 1);
  assert.equal(r1.fixtures[0].id, '9002');
  assert.equal(r2.fixtures[0].id, '9002');
  assert.equal(r3.fixtures[0].id, '9002');
});

test('3. Uncached fixture timeout rejects cleanly without stale data', async () => {
  setHighlightlyTransport(async () => {
    const err = new Error('Highlightly API request timed out.');
    err.statusCode = 504;
    err.code = 'HIGHLIGHTLY_TIMEOUT';
    throw err;
  });

  await assert.rejects(
    () => getRealFixtures({ date: '2099-01-03', limit: 50 }),
    (err) => err.code === 'HIGHLIGHTLY_TIMEOUT'
  );
});
