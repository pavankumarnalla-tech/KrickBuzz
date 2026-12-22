import { prisma } from '../config/prisma.js';

export async function ensureDemoMatch() {
  return prisma.match.upsert({
    where: { id: 'demo' },
    update: {},
    create: {
      id: 'demo',
      title: 'Southern Strikers vs Northern Capitals (Demo)',
      teamA: 'Southern Strikers',
      teamB: 'Northern Capitals',
      status: 'LIVE',
    },
  });
}

export async function updateMatchStatus(matchId, status) {
  return prisma.match.update({
    where: { id: matchId },
    data: { status },
  });
}

export async function getMatchById(matchId) {
  return prisma.match.findUnique({
    where: { id: matchId },
  });
}

export async function getBallsForMatch(matchId) {
  return prisma.ball.findMany({
    where: { matchId },
    orderBy: { seq: 'asc' },
  });
}

export async function getBallsForMatchSince(matchId, sinceSeq = 0) {
  return prisma.ball.findMany({
    where: {
      matchId,
      seq: { gt: sinceSeq },
    },
    orderBy: { seq: 'asc' },
  });
}

export async function getLatestSeq(matchId) {
  const latest = await prisma.ball.findFirst({
    where: { matchId },
    orderBy: { seq: 'desc' },
    select: { seq: true },
  });
  return latest?.seq ?? 0;
}

export async function createBall({
  matchId,
  innings,
  seq,
  over,
  ballNumber,
  runs,
  isWicket,
  isLegal,
}) {
  return prisma.ball.create({
    data: {
      matchId,
      innings,
      seq,
      over,
      ballNumber,
      runs,
      isWicket,
      isLegal,
    },
  });
}
