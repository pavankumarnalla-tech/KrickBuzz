import { prisma } from '../config/prisma.js';
import { DEMO_ROSTER_PLAYERS } from '../data/demoRoster.js';

export async function ensureDemoMatch() {
  const match = await prisma.match.upsert({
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

  const existingPlayers = await prisma.player.count({ where: { matchId: 'demo' } });
  if (existingPlayers < DEMO_ROSTER_PLAYERS.length) {
    await prisma.$transaction(
      DEMO_ROSTER_PLAYERS.map((player) =>
        prisma.player.upsert({
          where: { id: player.id },
          update: {},
          create: player,
        })
      )
    );
  }

  return match;
}

export async function getPlayersForMatch(matchId) {
  const all = await prisma.player.findMany({
    where: { matchId },
    orderBy: [{ teamName: 'asc' }, { battingOrder: 'asc' }],
  });
  return all;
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
  cycleNumber = 1,
  innings,
  seq,
  over,
  ballNumber,
  runs,
  isWicket,
  isLegal,
  strikerId = null,
  nonStrikerId = null,
  bowlerId = null,
  dismissedPlayerId = null,
}) {
  return prisma.ball.create({
    data: {
      matchId,
      cycleNumber,
      innings,
      seq,
      over,
      ballNumber,
      runs,
      isWicket,
      isLegal,
      strikerId,
      nonStrikerId,
      bowlerId,
      dismissedPlayerId,
    },
  });
}
