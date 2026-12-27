import { prisma } from '../config/prisma.js';
import { calculateRunRates, formatOvers } from '../engine/matchEngine.js';
import { generateAiConversation } from './aiProvider.service.js';
import { getMatchById, getPlayersForMatch } from './ball.service.js';
import { broadcastInningsSummary } from '../ws/wsServer.js';

const inflightByKey = new Map();

export async function getInningsSummariesForMatch(matchId, cycleNumber = null) {
  return prisma.inningsSummary.findMany({
    where: {
      matchId,
      ...(cycleNumber !== null && cycleNumber !== undefined ? { cycleNumber } : {}),
    },
    orderBy: [{ cycleNumber: 'desc' }, { innings: 'asc' }],
  });
}

function computeInningsAnalytics(balls, match, playerById, innings) {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extras = 0;
  let fours = 0;
  let sixes = 0;

  const batterMap = new Map();
  const bowlerMap = new Map();

  for (const b of balls) {
    runs += b.runs;
    if (b.isLegal) {
      legalBalls += 1;
      if (b.runs === 4) fours += 1;
      if (b.runs === 6) sixes += 1;
    } else {
      extras += 1;
    }
    if (b.isWicket) {
      wickets += 1;
    }

    if (b.strikerId) {
      if (!batterMap.has(b.strikerId)) {
        batterMap.set(b.strikerId, {
          id: b.strikerId,
          name: playerById.get(b.strikerId)?.name || 'Unknown Batter',
          runs: 0,
          balls: 0,
          fours: 0,
          sixes: 0,
        });
      }
      const stat = batterMap.get(b.strikerId);
      if (b.isLegal) {
        stat.runs += b.runs;
        stat.balls += 1;
        if (b.runs === 4) stat.fours += 1;
        if (b.runs === 6) stat.sixes += 1;
      }
    }

    if (b.bowlerId) {
      if (!bowlerMap.has(b.bowlerId)) {
        bowlerMap.set(b.bowlerId, {
          id: b.bowlerId,
          name: playerById.get(b.bowlerId)?.name || 'Unknown Bowler',
          runsConceded: 0,
          legalBalls: 0,
          wickets: 0,
        });
      }
      const bStat = bowlerMap.get(b.bowlerId);
      bStat.runsConceded += b.runs;
      if (b.isLegal) bStat.legalBalls += 1;
      if (b.isWicket) bStat.wickets += 1;
    }
  }

  const battingTeam = innings === 2 ? match?.teamB || 'Team B' : match?.teamA || 'Team A';
  const bowlingTeam = innings === 2 ? match?.teamA || 'Team A' : match?.teamB || 'Team B';
  const overs = formatOvers(legalBalls, 6);
  const { currentRunRate } = calculateRunRates({ runs, legalBalls, innings });

  const battingLeaders = Array.from(batterMap.values())
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls)
    .slice(0, 3);

  const bowlingLeaders = Array.from(bowlerMap.values())
    .sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)
    .slice(0, 3)
    .map((b) => ({
      ...b,
      overs: formatOvers(b.legalBalls, 6),
    }));

  return {
    innings,
    battingTeam,
    bowlingTeam,
    runs,
    wickets,
    legalBalls,
    overs,
    extras,
    fours,
    sixes,
    runRate: currentRunRate,
    hasBattingStats: battingLeaders.length > 0,
    hasBowlingStats: bowlingLeaders.length > 0,
    battingLeaders,
    bowlingLeaders,
  };
}

function buildInningsSummaryPrompt(match, analytics) {
  const battingText = analytics.hasBattingStats
    ? analytics.battingLeaders
        .map((p) => `${p.name}: ${p.runs} (${p.balls}b, ${p.fours}x4, ${p.sixes}x6)`)
        .join('; ')
    : 'Unavailable (no batter IDs recorded in persisted deliveries).';

  const bowlingText = analytics.hasBowlingStats
    ? analytics.bowlingLeaders
        .map((p) => `${p.name}: ${p.wickets}/${p.runsConceded} (${p.overs} ov)`)
        .join('; ')
    : 'Unavailable (no bowler IDs recorded in persisted deliveries).';

  return {
    systemInstruction: [
      'You are a concise cricket broadcast analyst.',
      'Summarize the completed innings strictly using the persisted statistics provided.',
      'Never invent player names, partnerships, or numbers that are not in the data.',
      'If batting or bowling player statistics are marked Unavailable, clearly state that player-level stats are unavailable instead of guessing.',
      'Respond ONLY with valid JSON matching: {"summary": string, "highlights": [string, string, string]}.',
      'The "highlights" array MUST contain EXACTLY 3 concise, meaningful highlights.',
    ].join('\n'),
    userPrompt: [
      `Match: ${match?.title || 'Demo Match'} (${analytics.battingTeam} batting vs ${analytics.bowlingTeam})`,
      `Completed Innings: ${analytics.innings}`,
      `Final Score: ${analytics.runs}/${analytics.wickets} in ${analytics.overs} overs (CRR: ${analytics.runRate.toFixed(2)})`,
      `Boundaries & Extras: ${analytics.fours} fours, ${analytics.sixes} sixes, ${analytics.extras} extras`,
      `Top Batters: ${battingText}`,
      `Top Bowlers: ${bowlingText}`,
    ].join('\n'),
  };
}

function normalizeSummaryResponse(rawText, analytics) {
  const cleaned = String(rawText || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  let summary = '';
  let highlights = [];

  try {
    const parsed = JSON.parse(cleaned);
    if (typeof parsed?.summary === 'string') {
      summary = parsed.summary.trim();
    }
    if (Array.isArray(parsed?.highlights)) {
      highlights = parsed.highlights
        .map((h) => String(h || '').trim())
        .filter(Boolean);
    }
  } catch {
    const lines = cleaned
      .split('\n')
      .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
      .filter(Boolean);
    if (lines.length > 0) {
      summary = lines[0];
      highlights = lines.slice(1);
    }
  }

  if (!summary) {
    summary = `${analytics.battingTeam} finished Innings ${analytics.innings} on ${analytics.runs}/${analytics.wickets} in ${analytics.overs} overs (CRR ${analytics.runRate.toFixed(2)}).`;
  }

  // Ensure exactly 3 grounded highlights without inventing any statistics
  const fallbackFacts = [
    `${analytics.battingTeam} posted ${analytics.runs}/${analytics.wickets} in ${analytics.overs} overs at ${analytics.runRate.toFixed(2)} RPO.`,
    `Boundary count: ${analytics.fours} fours and ${analytics.sixes} sixes, with ${analytics.extras} extras conceded.`,
    analytics.hasBattingStats
      ? `Top scorer: ${analytics.battingLeaders[0].name} with ${analytics.battingLeaders[0].runs} runs (${analytics.battingLeaders[0].balls} balls).`
      : 'Individual player batting/bowling statistics were unavailable in persisted ball records.',
  ];

  const uniqueHighlights = [];
  for (const h of highlights) {
    if (!uniqueHighlights.includes(h) && uniqueHighlights.length < 3) {
      uniqueHighlights.push(h);
    }
  }
  for (const fact of fallbackFacts) {
    if (uniqueHighlights.length >= 3) break;
    if (!uniqueHighlights.includes(fact)) {
      uniqueHighlights.push(fact);
    }
  }

  return {
    summary,
    highlights: uniqueHighlights.slice(0, 3),
  };
}

/**
 * Generates an AI innings summary with exactly 3 highlights asynchronously,
 * persists it once per (matchId, cycleNumber, innings), and broadcasts via WS.
 * Never throws so it cannot disrupt the simulator or next innings.
 */
export async function generateAndBroadcastInningsSummary(
  { matchId, cycleNumber = 1, innings },
  options = {}
) {
  if (!matchId || !innings) return null;

  const key = `${matchId}:${cycleNumber}:${innings}`;
  if (inflightByKey.has(key)) {
    return inflightByKey.get(key);
  }

  const runPromise = (async () => {
    try {
      const existing = await prisma.inningsSummary.findUnique({
        where: {
          matchId_cycleNumber_innings: { matchId, cycleNumber, innings },
        },
      });
      if (existing) {
        return existing;
      }

      const [match, players, inningsBalls] = await Promise.all([
        getMatchById(matchId),
        getPlayersForMatch(matchId),
        prisma.ball.findMany({
          where: { matchId, cycleNumber, innings },
          orderBy: { seq: 'asc' },
        }),
      ]);

      if (!match || inningsBalls.length === 0) {
        return null;
      }

      const playerById = new Map(players.map((p) => [p.id, p]));
      const analytics = computeInningsAnalytics(inningsBalls, match, playerById, innings);
      const { systemInstruction, userPrompt } = buildInningsSummaryPrompt(match, analytics);

      const aiResult = await generateAiConversation({
        systemInstruction,
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        temperature: options.temperature ?? 0.3,
        maxOutputTokens: options.maxOutputTokens ?? 350,
      });

      const { summary, highlights } = normalizeSummaryResponse(aiResult?.text, analytics);
      const provider = aiResult?.provider || 'groq';

      try {
        const saved = await prisma.inningsSummary.create({
          data: {
            matchId,
            cycleNumber,
            innings,
            summary,
            highlights,
            provider,
          },
        });
        broadcastInningsSummary(saved);
        return saved;
      } catch (dbErr) {
        if (dbErr?.code === 'P2002') {
          return prisma.inningsSummary.findUnique({
            where: {
              matchId_cycleNumber_innings: { matchId, cycleNumber, innings },
            },
          });
        }
        throw dbErr;
      }
    } catch (err) {
      console.warn(
        `[AI Innings Summary] Failed for match=${matchId} cycle=${cycleNumber} innings=${innings}:`,
        err?.message || err
      );
      return null;
    } finally {
      inflightByKey.delete(key);
    }
  })();

  inflightByKey.set(key, runPromise);
  return runPromise;
}
