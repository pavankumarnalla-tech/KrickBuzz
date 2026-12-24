import { prisma } from '../config/prisma.js';
import { getMatchById } from './ball.service.js';

const createHttpError = (statusCode, message) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
};

function formatChatMessage(record) {
  return {
    id: record.id,
    matchId: record.matchId,
    userId: record.userId,
    username: record.user?.name || 'Fan',
    text: record.content,
    createdAt: record.createdAt,
  };
}

export async function getChatHistory(matchId, limit = 50) {
  const match = await getMatchById(matchId);
  if (!match) {
    throw createHttpError(404, `Match "${matchId}" does not exist.`);
  }

  const rows = await prisma.chatMessage.findMany({
    where: { matchId },
    orderBy: { createdAt: 'desc' },
    take: limit,
    include: {
      user: {
        select: { id: true, name: true },
      },
    },
  });

  return rows.reverse().map(formatChatMessage);
}

export async function createChatMessage({ matchId, userId, text }) {
  const match = await getMatchById(matchId);
  if (!match) {
    throw createHttpError(404, `Match "${matchId}" does not exist.`);
  }

  const created = await prisma.chatMessage.create({
    data: {
      matchId,
      userId,
      content: text,
    },
    include: {
      user: {
        select: { id: true, name: true },
      },
    },
  });

  return formatChatMessage(created);
}
