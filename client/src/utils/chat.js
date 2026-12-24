/**
 * Merges incoming chat messages into an existing list, deduplicating by id
 * and preserving chronological createdAt order.
 */
export function mergeChatMessagesDeduplicated(existingMessages, incomingMessages) {
  const byId = new Map();
  for (const msg of existingMessages) {
    if (msg?.id) {
      byId.set(msg.id, msg);
    }
  }
  for (const msg of incomingMessages) {
    if (msg?.id && !byId.has(msg.id)) {
      byId.set(msg.id, msg);
    }
  }
  return Array.from(byId.values()).sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );
}
