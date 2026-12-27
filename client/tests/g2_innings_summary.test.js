import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('InningsSummaryCard, useMatchWebSocket, and MatchDemoPage integrate AI innings summaries', () => {
  const card = readFileSync(new URL('../src/components/match/InningsSummaryCard.jsx', import.meta.url), 'utf8');
  const wsHook = readFileSync(new URL('../src/hooks/useMatchWebSocket.js', import.meta.url), 'utf8');
  const demoPage = readFileSync(new URL('../src/pages/MatchDemoPage.jsx', import.meta.url), 'utf8');

  assert.match(card, /AI Innings Summary/);
  assert.match(card, /highlights\.slice\(0, 3\)/);
  assert.match(wsHook, /data\?\.type === 'innings_summary'/);
  assert.match(demoPage, /InningsSummaryCard/);
  assert.match(demoPage, /onInningsSummary:\s*handleIncomingInningsSummary/);
  assert.match(demoPage, /data\.inningsSummaries/);
});
