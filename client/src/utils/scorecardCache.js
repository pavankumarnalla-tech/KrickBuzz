const DB_NAME = 'krikbuzz_offline_db';
const DB_VERSION = 1;
const STORE_NAME = 'scorecards';
export const DEFAULT_SCORECARD_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function openScorecardDb(idbFactory) {
  return new Promise((resolve, reject) => {
    try {
      const req = idbFactory.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'matchId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB open failed.'));
    } catch (err) {
      reject(err);
    }
  });
}

function createDefaultIdbAdapter() {
  const idbFactory = typeof indexedDB !== 'undefined' ? indexedDB : null;
  if (!idbFactory) return null;

  return {
    async get(matchId) {
      const db = await openScorecardDb(idbFactory);
      try {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const store = tx.objectStore(STORE_NAME);
          const req = store.get(matchId);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => reject(req.error || new Error('IndexedDB get failed.'));
        });
      } finally {
        db.close();
      }
    },
    async put(record) {
      const db = await openScorecardDb(idbFactory);
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          store.put(record);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error || new Error('IndexedDB put failed.'));
        });
      } finally {
        db.close();
      }
    },
    async delete(matchId) {
      const db = await openScorecardDb(idbFactory);
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          store.delete(matchId);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error || new Error('IndexedDB delete failed.'));
        });
      } finally {
        db.close();
      }
    },
  };
}

/**
 * Persists only public match/scoreboard/ball snapshot fields to IndexedDB.
 * Never stores auth tokens, user profiles, chat, predictions, or Ask history.
 */
export async function saveCachedScorecard(
  matchId,
  snapshot,
  { now = Date.now(), storage = null } = {}
) {
  if (!matchId || !snapshot?.match || !snapshot?.scoreboard) {
    return false;
  }

  const adapter = storage || createDefaultIdbAdapter();
  if (!adapter) return false;

  const record = {
    matchId,
    match: {
      id: snapshot.match.id,
      title: snapshot.match.title,
      teamA: snapshot.match.teamA,
      teamB: snapshot.match.teamB,
      status: snapshot.match.status,
    },
    scoreboard: snapshot.scoreboard,
    currentActors: snapshot.currentActors || null,
    balls: Array.isArray(snapshot.balls) ? snapshot.balls : [],
    cachedAt: now,
  };

  try {
    await adapter.put(record);
    return true;
  } catch {
    return false;
  }
}

export async function loadCachedScorecard(
  matchId,
  { maxAgeMs = DEFAULT_SCORECARD_MAX_AGE_MS, now = Date.now(), storage = null } = {}
) {
  if (!matchId) {
    return { status: 'miss', data: null, cachedAt: null };
  }

  const adapter = storage || createDefaultIdbAdapter();
  if (!adapter) {
    return { status: 'miss', data: null, cachedAt: null };
  }

  try {
    const record = await adapter.get(matchId);
    if (!record || !record.match || !record.scoreboard || typeof record.cachedAt !== 'number') {
      return { status: 'miss', data: null, cachedAt: null };
    }

    if (now - record.cachedAt > maxAgeMs) {
      await adapter.delete(matchId).catch(() => {});
      return { status: 'expired', data: null, cachedAt: record.cachedAt };
    }

    return {
      status: 'hit',
      data: {
        match: record.match,
        scoreboard: record.scoreboard,
        currentActors: record.currentActors || null,
        balls: Array.isArray(record.balls) ? record.balls : [],
      },
      cachedAt: record.cachedAt,
    };
  } catch {
    return { status: 'miss', data: null, cachedAt: null };
  }
}
