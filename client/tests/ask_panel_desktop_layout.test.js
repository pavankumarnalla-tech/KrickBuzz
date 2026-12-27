import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('AskMatchPanel input form uses min-w-0 wrappers and shrink-0 buttons to prevent desktop overflow', () => {
  const panel = readFileSync(
    new URL('../src/components/match/AskMatchPanel.jsx', import.meta.url),
    'utf8'
  );

  assert.match(panel, /className="flex flex-col sm:flex-row sm:items-center gap-2 w-full min-w-0"/);
  assert.match(panel, /className="flex flex-1 min-w-0 items-center gap-2"/);
  assert.match(panel, /className="flex-1 w-full min-w-0/);
  assert.match(panel, /className="shrink-0 px-2\.5"/);
  assert.match(panel, /type="submit"[^>]*className="shrink-0"/);
});
