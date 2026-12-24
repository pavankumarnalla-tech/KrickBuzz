import { asyncHandler } from '../utils/asyncHandler.js';
import { createChatMessage, getChatHistory } from '../services/chat.service.js';
import { moderateChatMessage } from '../services/moderation.service.js';
import { broadcastChatMessage } from '../ws/wsServer.js';

const MAX_MESSAGE_LENGTH = 500;
const IDEMPOTENCY_TTL_MS = 120_000;

const completedRequests = new Map();
const inflightRequests = new Map();

export function resetChatIdempotency() {
  completedRequests.clear();
  inflightRequests.clear();
}

function getCachedIdempotentMessage(key) {
  const entry = completedRequests.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    completedRequests.delete(key);
    return null;
  }
  return entry.message;
}

export const getMatchChat = asyncHandler(async (req, res) => {
  const { id: matchId } = req.params;
  const messages = await getChatHistory(matchId);
  return res.status(200).json({ messages });
});

export const postMatchChat = asyncHandler(async (req, res) => {
  const { id: matchId } = req.params;
  const { text, clientMessageId } = req.body ?? {};

  if (typeof text !== 'string' || text.trim().length === 0) {
    return res.status(400).json({
      error: 'Validation Error',
      message: 'Message text is required.',
    });
  }

  const trimmedText = text.trim();
  if (trimmedText.length > MAX_MESSAGE_LENGTH) {
    return res.status(400).json({
      error: 'Validation Error',
      message: `Message cannot exceed ${MAX_MESSAGE_LENGTH} characters.`,
    });
  }

  const cleanClientId =
    typeof clientMessageId === 'string' && clientMessageId.trim().length > 0
      ? clientMessageId.trim().slice(0, 64)
      : null;

  const idempotencyKey = cleanClientId
    ? `${matchId}:${req.user.id}:${cleanClientId}`
    : null;

  if (idempotencyKey) {
    const cached = getCachedIdempotentMessage(idempotencyKey);
    if (cached) {
      return res.status(201).json({ message: cached, deduplicated: true });
    }
    if (inflightRequests.has(idempotencyKey)) {
      const result = await inflightRequests.get(idempotencyKey);
      return res.status(result.status).json(result.body);
    }
  }

  const processPromise = (async () => {
    const moderation = await moderateChatMessage(trimmedText);
    if (!moderation.allowed) {
      return {
        status: 422,
        body: {
          error: 'Moderation Rejected',
          message: moderation.reason || 'Message rejected by content moderation.',
        },
      };
    }

    const savedMessage = await createChatMessage({
      matchId,
      userId: req.user.id,
      text: trimmedText,
    });

    broadcastChatMessage(savedMessage);

    if (idempotencyKey) {
      completedRequests.set(idempotencyKey, {
        message: savedMessage,
        expiresAt: Date.now() + IDEMPOTENCY_TTL_MS,
      });
    }

    return {
      status: 201,
      body: { message: savedMessage },
    };
  })();

  if (idempotencyKey) {
    inflightRequests.set(idempotencyKey, processPromise);
  }

  try {
    const result = await processPromise;
    return res.status(result.status).json(result.body);
  } finally {
    if (idempotencyKey) {
      inflightRequests.delete(idempotencyKey);
    }
  }
});
