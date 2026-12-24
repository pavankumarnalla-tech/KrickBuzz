import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeCommentariesDeduplicated } from '../src/utils/commentary.js';

test('mergeCommentariesDeduplicated deduplicates by id and sorts chronologically', () => {
  const existing = [
    { id: 'c2', overRef: 'Inn 1 • 0.2', text: 'Second', createdAt: '2026-12-22T10:00:02.000Z' },
    { id: 'c1', overRef: 'Inn 1 • 0.1', text: 'First', createdAt: '2026-12-22T10:00:01.000Z' },
  ];
  const incoming = [
    { id: 'c2', overRef: 'Inn 1 • 0.2', text: 'Second', createdAt: '2026-12-22T10:00:02.000Z' },
    { id: 'c3', overRef: 'Inn 1 • 0.3', text: 'Third', createdAt: '2026-12-22T10:00:03.000Z' },
  ];

  const merged = mergeCommentariesDeduplicated(existing, incoming);
  assert.deepEqual(
    merged.map((c) => c.id),
    ['c1', 'c2', 'c3']
  );
});
