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

function buildRealMatchStateFingerprint(match) {
  if (!match) return '';
  const st = match.state || {};
  return JSON.stringify({
    desc: st.description || '',
    report: st.report || '',
    home: st.home?.score || '',
    away: st.away?.score || '',
    winner: st.winningTeamId ?? null,
  });
}

function buildRealMatchInsightPrompt(match) {
  const homeName = match.homeTeam?.name || 'Home Team';
  const awayName = match.awayTeam?.name || 'Away Team';
  const homeScore = match.state?.home?.score || 'Yet to bat / N/A';
  const awayScore = match.state?.away?.score || 'Yet to bat / N/A';
  const status = match.state?.description || 'Status unavailable';
  const report = match.state?.report || '';
  const venue = match.venue?.name ? `${match.venue.name}${match.venue.city ? `, ${match.venue.city}` : ''}` : '';

  return [
    'You are a concise, professional cricket broadcast analyst.',
    'Write 1-2 short sentences (max 40 words) summarizing the current match situation.',
    'STRICT RULE: Use ONLY the confirmed facts below. Do NOT invent ball-by-ball deliveries, player statistics, or events not explicitly stated.',
    `Match: ${homeName} vs ${awayName} (${match.format || 'Cricket'})`,
    venue ? `Venue: ${venue}` : null,
    `Status: ${status}`,
    `${homeName}: ${homeScore}`,
    `${awayName}: ${awayScore}`,
    report ? `Official Note: ${report}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Generates an AI insight for a real Highlightly match only when meaningful state changes.
 * Never generates fake ball-by-ball commentary and never throws.
 */
export async function generateAndBroadcastRealMatchInsight(realMatchId, prevMatch, nextMatch) {
  try {
    if (!realMatchId || !nextMatch) return null;

    const prevFp = buildRealMatchStateFingerprint(prevMatch);
    const nextFp = buildRealMatchStateFingerprint(nextMatch);
    if (prevMatch && prevFp === nextFp) {
      return null;
    }

    const scoreParts = [
      nextMatch.state?.home?.score
        ? `${nextMatch.homeTeam?.shortName || nextMatch.homeTeam?.name || 'Home'}: ${nextMatch.state.home.score}`
        : null,
      nextMatch.state?.away?.score
        ? `${nextMatch.awayTeam?.shortName || nextMatch.awayTeam?.name || 'Away'}: ${nextMatch.state.away.score}`
        : null,
    ].filter(Boolean);
    const stateSummary =
      scoreParts.length > 0
        ? scoreParts.join(' | ')
        : nextMatch.state?.description || 'Match Update';
    const overRef = `AI Insight • ${stateSummary}`.slice(0, 120);

    const latest = await prisma.commentary.findFirst({
      where: { matchId: realMatchId },
      orderBy: { createdAt: 'desc' },
    });
    if (latest && latest.overRef === overRef) {
      return null;
    }

    const prompt = buildRealMatchInsightPrompt(nextMatch);
    const text = await generateGeminiText(prompt, {
      temperature: 0.4,
      maxOutputTokens: 120,
    });

    const saved = await prisma.commentary.create({
      data: {
        matchId: realMatchId,
        overRef,
        text,
        isAi: true,
      },
    });

    broadcastCommentary(saved);
    return saved;
  } catch (err) {
    console.warn('[AI Real Match Insight] Skipped insight generation:', err.message);
    return null;
  }
}
