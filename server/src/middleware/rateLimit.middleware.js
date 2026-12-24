const WINDOW_MS = 10_000;
const MAX_MESSAGES_PER_WINDOW = 5;

const userTimestamps = new Map();

export function resetChatRateLimiter() {
  userTimestamps.clear();
}

/**
 * Enforces 5 chat messages per user per 10 seconds.
 */
export function chatRateLimit(req, res, next) {
  const userId = req.user?.id;
  if (!userId) {
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'Authentication is required.',
    });
  }

  const now = Date.now();
  const windowStart = now - WINDOW_MS;
  const existing = userTimestamps.get(userId) || [];
  const recent = existing.filter((ts) => ts > windowStart);

  if (recent.length >= MAX_MESSAGES_PER_WINDOW) {
    userTimestamps.set(userId, recent);
    return res.status(429).json({
      error: 'Too Many Requests',
      message: 'Rate limit exceeded: maximum 5 messages per 10 seconds.',
    });
  }

  recent.push(now);
  userTimestamps.set(userId, recent);
  return next();
}
