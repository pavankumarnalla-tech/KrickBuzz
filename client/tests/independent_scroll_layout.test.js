import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientSrcDir = path.resolve(__dirname, '../src');

test('MainLayout locks desktop viewport height only for /match/demo', () => {
  const src = fs.readFileSync(path.join(clientSrcDir, 'layouts/MainLayout.jsx'), 'utf8');
  assert.match(src, /\/match\/demo/);
  assert.doesNotMatch(src, /\/real-matches/);
  assert.match(src, /lg:fixed lg:inset-0 lg:h-screen lg:overflow-hidden/);
  assert.match(src, /lg:min-h-0 lg:overflow-hidden/);
});

test('MatchDemoPage configures independent desktop scroll containers and mobile ordering', () => {
  const src = fs.readFileSync(path.join(clientSrcDir, 'pages/MatchDemoPage.jsx'), 'utf8');
  assert.match(src, /lg:h-full lg:flex lg:flex-col lg:overflow-hidden/);
  assert.match(src, /lg:col-span-4 lg:space-y-4 lg:h-full lg:min-h-0 lg:overflow-y-auto/);
  assert.match(src, /lg:col-span-8 lg:space-y-6 lg:h-full lg:min-h-0 lg:overflow-y-auto/);
  assert.match(src, /order-1 lg:order-none/);
  assert.match(src, /order-2 lg:order-none/);
  assert.match(src, /order-3 lg:order-none/);
  assert.match(src, /order-4 lg:order-none/);
});
