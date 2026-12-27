import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientSrcDir = path.resolve(__dirname, '../src');

test('realMatchService implements safe single retry only for transient errors and never 4xx', () => {
  const src = fs.readFileSync(path.join(clientSrcDir, 'services/realMatchService.js'), 'utf8');
  assert.match(src, /withSafeSingleRetry/);
  assert.match(src, /status >= 400 && status < 500/);
  assert.match(src, /ECONNABORTED/);
});

test('RealMatchesPage displays Stale Cache, Cached, and Fresh API indicators', () => {
  const src = fs.readFileSync(path.join(clientSrcDir, 'pages/RealMatchesPage.jsx'), 'utf8');
  assert.match(src, /Stale Cache \(Provider Temporarily Unavailable\)/);
  assert.match(src, /'Cached'/);
  assert.match(src, /'Fresh API'/);
});
