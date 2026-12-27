import { prisma } from '../config/prisma.js';
import { formatOvers } from '../engine/matchEngine.js';
import { getMatchById } from './ball.service.js';
import { generateGeminiText } from './gemini.service.js';
import { broadcastCommentary } from '../ws/wsServer.js';

const createHttpError = (statusCode, message) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
};

export async function getMatchCommentaries(matchId, limit = 50) {
  const match = await getMatchById(matchId);
  if (!match) {
    throw createHttpError(404, `Match "${matchId}" does not exist.`);
  }

  const rows = await prisma.commentary.findMany({
    where: { matchId },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });

  return rows.reverse();
}

function buildCommentaryPrompt(ball, state) {
  const outcome = ball.isWicket
    ? 'WICKET'
    : !ball.isLegal
      ? `EXTRA (${ball.runs} run${ball.runs === 1 ? '' : 's'})`
      : `${ball.runs} run${ball.runs === 1 ? '' : 's'}`;

  const overs = state
    ? formatOvers(state.legalBalls, state.config?.ballsPerOver ?? 6)
    : `${ball.over}.${ball.ballNumber}`;

  const scoreLine = state
    ? `Score: ${state.runs}/${state.wickets} in ${overs} overs (Innings ${state.innings}).`
    : `Innings ${ball.innings}, Over ${ball.over}.${ball.ballNumber}.`;

  return [
    'You are a concise, professional cricket broadcast commentator.',
    'Write 1 short, engaging commentary sentence (max 25 words) for this delivery.',
    'Do not invent player names or statistics not provided below.',
    `Delivery: Seq #${ball.seq}, Over ${ball.over}.${ball.ballNumber}, Outcome: ${outcome}.`,
    scoreLine,
  ].join('\n');
}

/**
 * Generates AI commentary asynchronously, persists it to Supabase, and broadcasts over WebSocket.
 * Never throws so it cannot disrupt ball simulation or score broadcasting.
 */
export async function generateAndBroadcastCommentary(ball, state) {
  try {
    const prompt = buildCommentaryPrompt(ball, state);
    const text = await generateGeminiText(prompt, {
      temperature: 0.5,
      maxOutputTokens: 100,
    });

    const overRef = `Inn ${ball.innings} • ${ball.over}.${ball.ballNumber}`;
    const saved = await prisma.commentary.create({
      data: {
        matchId: ball.matchId,
        overRef,
        text,
        isAi: true,
      },
    });

    broadcastCommentary(saved);
    return saved;
  } catch (err) {
    console.warn('[AI Commentary] Skipped commentary generation:', err.message);
    return null;
  }
}
