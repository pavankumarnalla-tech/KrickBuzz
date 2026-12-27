import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergeChatMessagesDeduplicated } from '../src/utils/chat.js';
import { mergeCommentariesDeduplicated } from '../src/utils/commentary.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientSrcDir = path.resolve(__dirname, '../src');

test('Chat WS single-object payload wrapped in array merges and deduplicates repeated events', () => {
  const existing = [
    { id: 'c1', text: 'First message', createdAt: '2026-12-26T10:00:00.000Z' },
  ];
  const incomingObj = {
    id: 'c2',
    text: 'Incoming WS message',
    createdAt: '2026-12-26T10:01:00.000Z',
  };

  const afterFirst = mergeChatMessagesDeduplicated(existing, [incomingObj]);
  assert.equal(afterFirst.length, 2);
  assert.equal(afterFirst[1].id, 'c2');

  const afterDuplicate = mergeChatMessagesDeduplicated(afterFirst, [incomingObj]);
  assert.equal(afterDuplicate.length, 2);
});

test('Commentary WS single-object payload wrapped in array merges and deduplicates repeated events', () => {
  const existing = [
    { id: 'n1', overRef: 'AI Insight • 1', text: 'Note 1', createdAt: '2026-12-26T10:00:00.000Z' },
  ];
  const incomingObj = {
    id: 'n2',
    overRef: 'AI Insight • 2',
    text: 'Note 2',
    createdAt: '2026-12-26T10:02:00.000Z',
  };

  const afterFirst = mergeCommentariesDeduplicated(existing, [incomingObj]);
  assert.equal(afterFirst.length, 2);
  assert.equal(afterFirst[1].id, 'n2');

  const afterDuplicate = mergeCommentariesDeduplicated(afterFirst, [incomingObj]);
  assert.equal(afterDuplicate.length, 2);
});

test('MatchDemoPage wraps single WS/HTTP chat and commentary items in arrays', () => {
  const src = fs.readFileSync(path.join(clientSrcDir, 'pages/MatchDemoPage.jsx'), 'utf8');
  assert.match(src, /mergeChatMessagesDeduplicated\(prev,\s*\[chatMsg\]\)/);
  assert.match(src, /mergeChatMessagesDeduplicated\(prev,\s*\[res\.message\]\)/);
  assert.match(src, /mergeCommentariesDeduplicated\(prev,\s*\[commentary\]\)/);
});

test('PredictionsPanel shows over prediction copy when logged out', () => {
  const src = fs.readFileSync(
    path.join(clientSrcDir, 'components/match/PredictionsPanel.jsx'),
    'utf8'
  );
  assert.match(src, /Sign in to submit over predictions/);
});
