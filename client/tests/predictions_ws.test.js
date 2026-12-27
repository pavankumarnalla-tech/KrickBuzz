import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('PredictionsPage forwards auth token to useMatchWebSocket, refreshes on 6th legal ball, and handles guest status', () => {
  const page = readFileSync(new URL('../src/pages/PredictionsPage.jsx', import.meta.url), 'utf8');
  const wsHook = readFileSync(new URL('../src/hooks/useMatchWebSocket.js', import.meta.url), 'utf8');

  assert.match(page, /const\s*\{\s*isAuthenticated,\s*isLoading:\s*authLoading,\s*token\s*\}\s*=\s*useAuth\(\)/);
  assert.match(page, /useMatchWebSocket\(\{[\s\S]*\btoken,/);
  assert.match(page, /enabled:\s*Boolean\(match\s*&&\s*token\s*&&\s*!loading\s*&&\s*!error\)/);
  assert.match(page, /ball\?\.isLegal\s*&&\s*ball\?\.ballNumber\s*===\s*6[\s\S]*loadPredictionsAndLeaderboard\(\)/);
  assert.match(page, /Sign in for live updates/);
  assert.match(wsHook, /new WebSocket\(wsUrl,\s*\['krikbuzz-ws',\s*token\]\)/);
});
