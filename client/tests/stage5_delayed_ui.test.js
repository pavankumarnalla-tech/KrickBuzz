import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientSrcDir = path.resolve(__dirname, '../src');

test('useMatchWebSocket handles delayed_real_match_update independently from real_match_update', () => {
  const src = fs.readFileSync(path.join(clientSrcDir, 'hooks/useMatchWebSocket.js'), 'utf8');
  assert.match(src, /onDelayedRealMatchUpdate/);
  assert.match(src, /data\?\.type === 'delayed_real_match_update'/);
});

test('realMatchService exposes fetchDelayedRealMatch on /real-matches/:id/delayed', () => {
  const src = fs.readFileSync(path.join(clientSrcDir, 'services/realMatchService.js'), 'utf8');
  assert.match(src, /export const fetchDelayedRealMatch/);
  assert.match(src, /\/delayed/);
});

test('RealMatchesPage loads delayed endpoint, ignores immediate WS bypass, and shows 5-Minute Delayed UI', () => {
  const src = fs.readFileSync(path.join(clientSrcDir, 'pages/RealMatchesPage.jsx'), 'utf8');
  assert.match(src, /fetchDelayedRealMatch/);
  assert.doesNotMatch(src, /fetchRealMatchDetail/);
  assert.match(src, /onDelayedRealMatchUpdate:\s*handleDelayedRealWsUpdate/);
  assert.doesNotMatch(src, /onRealMatchUpdate:/);
  assert.match(src, /5-Minute Delayed Feed/);
  assert.match(src, /Scoreboard: Waiting for first 5-minute delayed snapshot/);
  assert.match(src, /limit:\s*100/);
  assert.match(src, /selectedMeta/);
});
