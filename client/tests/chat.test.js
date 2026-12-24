import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeChatMessagesDeduplicated } from '../src/utils/chat.js';

test('mergeChatMessagesDeduplicated removes duplicate chat IDs on reconnect and sorts chronologically', () => {
  const existing = [
    { id: 'm2', username: 'B', text: 'Second', createdAt: '2026-12-22T10:00:02.000Z' },
    { id: 'm1', username: 'A', text: 'First', createdAt: '2026-12-22T10:00:01.000Z' },
  ];
  const incomingOnReconnect = [
    { id: 'm2', username: 'B', text: 'Second', createdAt: '2026-12-22T10:00:02.000Z' },
    { id: 'm3', username: 'C', text: 'Third', createdAt: '2026-12-22T10:00:03.000Z' },
  ];

  const merged = mergeChatMessagesDeduplicated(existing, incomingOnReconnect);
  assert.deepEqual(
    merged.map((m) => m.id),
    ['m1', 'm2', 'm3']
  );
});
