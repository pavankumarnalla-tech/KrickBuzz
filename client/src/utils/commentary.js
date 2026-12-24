/**
 * Merges incoming commentary entries into an existing list, deduplicating by id
 * and preserving chronological createdAt order.
 */
export function mergeCommentariesDeduplicated(existing, incoming) {
  const byId = new Map();
  for (const item of existing) {
    if (item?.id) {
      byId.set(item.id, item);
    }
  }
  for (const item of incoming) {
    if (item?.id && !byId.has(item.id)) {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values()).sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );
}
