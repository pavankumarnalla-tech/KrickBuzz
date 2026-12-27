import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { getMatchById } from './ball.service.js';
import {
  CRICKET_TOOL_DECLARATIONS,
  executeCricketTool,
} from './cricketTools.service.js';
import {
  generateAiConversation,
  generateAiConversationStream,
} from './aiProvider.service.js';

const createHttpError = (statusCode, message) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
};

function formatAskRecord(row) {
  return {
    id: row.id,
    role: row.role === 'model' ? 'assistant' : 'user',
    text: row.content,
    createdAt: row.createdAt,
  };
}

function getMaxMessages(maxTurnsOverride) {
  const turns = maxTurnsOverride ?? env.askHistoryMaxTurns ?? 6;
  return Math.max(1, turns) * 2;
}

export async function getAskHistory(matchId, userId, maxTurnsOverride) {
  const match = await getMatchById(matchId);
  if (!match) {
    throw createHttpError(404, `Match "${matchId}" does not exist.`);
  }

  const maxMessages = getMaxMessages(maxTurnsOverride);
  const rows = await prisma.askMessage.findMany({
    where: { matchId, userId },
    orderBy: { createdAt: 'desc' },
    take: maxMessages,
  });

  return rows.reverse().map(formatAskRecord);
}

export async function clearAskHistory(matchId, userId) {
  const match = await getMatchById(matchId);
  if (!match) {
    throw createHttpError(404, `Match "${matchId}" does not exist.`);
  }

  await prisma.askMessage.deleteMany({
    where: { matchId, userId },
  });

  return { cleared: true };
}

function sanitizeAiMarkdown(text) {
  if (typeof text !== 'string') return '';
  return text
    .replace(/\\([|#*_`~[\]])/g, '$1')
    .replace(/\/{3,}/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function buildSystemInstruction(match, matchContext) {
  const activeTitle = matchContext?.title || match.title;
  const activeTeamA = matchContext?.teamA || match.teamA;
  const activeTeamB = matchContext?.teamB || match.teamB;

  return [
    'You are Krikbuzz Live AI — an intelligent, conversational cricket assistant.',
    '',
    'ACTIVE VIEWPORT CONTEXT:',
    `- The user is currently viewing matchId="${match.id}": "${activeTitle}" (${activeTeamA} vs ${activeTeamB}).`,
    '',
    'CAPABILITIES & DATA SOURCES:',
    '1. General Cricket Knowledge: Answer rules, tactics, formats, player roles, strategies, and general cricket questions naturally using your cricket knowledge.',
    `2. Local Simulated Demo Match (matchId="${match.id}"): Whenever the user asks about the current batsman/striker, non-striker, bowler, live score, target, runs required, or "${activeTeamA}" / "${activeTeamB}" (including follow-ups like "Who is their current batsman?"), ALWAYS call get_demo_live_match_state or get_demo_team_roster to retrieve the latest persisted state. Clearly note that demo match players are fictional simulated players.`,
    `3. Predictions & Leaderboard (matchId="${match.id}"): Whenever the user asks about their submitted predictions, current prediction results, who is leading the leaderboard, how many points a user has, or how prediction points are calculated, ALWAYS call get_user_match_predictions or get_match_prediction_leaderboard. Never invent predictions, points, or rankings.`,
    '4. Real Cricket Data (OpenCricket API - Free Starter Plan): When the user asks about real-world matches, teams, players, scorecards, or competition standings/leaderboards, dynamically call the OpenCricket tools.',
    '5. Plan Boundaries: The current OpenCricket API key is on the Free Starter plan (historical data only). Real-time live scores (/v1/live), upcoming fixtures (/v1/fixtures), and ball-by-ball deliveries (/v1/matches/{id}/deliveries) require the Developer plan.',
    '',
    'STRICT ACCURACY & FORMATTING RULES:',
    '- Treat get_demo_live_match_state as the single authoritative source of truth for currentInnings, battingTeam, currentScore, runs, wickets, overs, target, and runsRequired.',
    '- Never mix completedFirstInningsSummary with the live currentInnings score, and never recalculate target or runsRequired yourself when the tool provides them.',
    '- If reliable current data is unavailable, clearly state that instead of guessing.',
    '- Never fabricate live scores, playing XIs, player stats, or match results.',
    '- Clearly distinguish fictional simulated demo players from real-world OpenCricket players.',
    '- Always fetch fresh tool data for live match or external data questions rather than relying on stale numbers from earlier turns.',
    '- Format answers cleanly in standard Markdown without escaping Markdown characters (never output \\|, \\#, \\*, or ////).',
  ].join('\n');
}

function buildInMemoryUpdatedHistory(orderedHistory, question, answer, maxMessages) {
  const tUser = new Date();
  const tModel = new Date(tUser.getTime() + 1);
  const combined = [
    ...orderedHistory.map(formatAskRecord),
    { id: `user-${tUser.getTime()}`, role: 'user', text: question, createdAt: tUser },
    { id: `model-${tModel.getTime()}`, role: 'assistant', text: answer, createdAt: tModel },
  ];
  return {
    tUser,
    tModel,
    updatedHistory: combined.slice(-maxMessages),
  };
}

export async function askMatchQuestion(matchId, question, userId, options = {}) {
  const tTotal0 = Date.now();
  const maxMessages = getMaxMessages(options.maxTurns);

  const tLoad0 = Date.now();
  const [match, recentRows] = await Promise.all([
    getMatchById(matchId),
    prisma.askMessage.findMany({
      where: { matchId, userId },
      orderBy: { createdAt: 'desc' },
      take: maxMessages,
    }),
  ]);
  const loadMs = Date.now() - tLoad0;

  if (!match) {
    throw createHttpError(404, `Match "${matchId}" does not exist.`);
  }

  const orderedHistory = recentRows.reverse();
  const contents = [
    ...orderedHistory.map((row) => ({
      role: row.role === 'model' ? 'model' : 'user',
      parts: [{ text: row.content }],
    })),
    {
      role: 'user',
      parts: [{ text: question }],
    },
  ];

  try {
    const tAi0 = Date.now();
    const { text: rawAnswer, toolsUsed, provider } = await generateAiConversation({
      systemInstruction: buildSystemInstruction(match, options.matchContext),
      contents,
      tools: CRICKET_TOOL_DECLARATIONS,
      toolExecutor: (name, args) => executeCricketTool(name, args, { userId, matchId }),
      temperature: 0.3,
      maxOutputTokens: 500,
    });
    const answer = sanitizeAiMarkdown(rawAnswer);
    const aiMs = Date.now() - tAi0;

    const { tUser, tModel, updatedHistory } = buildInMemoryUpdatedHistory(
      orderedHistory,
      question,
      answer,
      maxMessages
    );

    const tPersist0 = Date.now();
    await prisma.askMessage.createMany({
      data: [
        {
          matchId,
          userId,
          role: 'user',
          content: question,
          createdAt: tUser,
        },
        {
          matchId,
          userId,
          role: 'model',
          content: answer,
          createdAt: tModel,
        },
      ],
    });
    const persistMs = Date.now() - tPersist0;

    console.info(
      `[Ask AI Timing] match=${matchId} provider=${provider} totalMs=${Date.now() - tTotal0} loadMs=${loadMs} aiMs=${aiMs} persistMs=${persistMs} tools=${toolsUsed.join(',') || 'none'}`
    );

    return {
      matchId,
      answer,
      provider,
      toolsUsed,
      grounded: true,
      history: updatedHistory,
    };
  } catch (err) {
    console.warn(
      '[Ask AI] Failed to answer question:',
      err?.statusCode || 'unknown',
      err?.code || '',
      err?.message || err
    );
    if (err?.statusCode === 429 || err?.code === 'AI_RATE_LIMITED') {
      throw createHttpError(
        429,
        'AI assistant is temporarily busy (rate limit reached). Please wait a few seconds and try again.'
      );
    }
    if (err?.statusCode === 504 || err?.code === 'AI_TIMEOUT') {
      throw createHttpError(
        504,
        'AI assistant timed out while analyzing the match. Please try again.'
      );
    }
    throw createHttpError(
      503,
      'AI assistant is temporarily unavailable. Please try again shortly.'
    );
  }
}

export async function askMatchQuestionStream(matchId, question, userId, options = {}) {
  const maxMessages = getMaxMessages(options.maxTurns);
  const [match, recentRows] = await Promise.all([
    getMatchById(matchId),
    prisma.askMessage.findMany({
      where: { matchId, userId },
      orderBy: { createdAt: 'desc' },
      take: maxMessages,
    }),
  ]);

  if (!match) {
    throw createHttpError(404, `Match "${matchId}" does not exist.`);
  }

  const orderedHistory = recentRows.reverse();
  const contents = [
    ...orderedHistory.map((row) => ({
      role: row.role === 'model' ? 'model' : 'user',
      parts: [{ text: row.content }],
    })),
    {
      role: 'user',
      parts: [{ text: question }],
    },
  ];

  try {
    const { text: rawAnswer, toolsUsed, provider } = await generateAiConversationStream({
      systemInstruction: buildSystemInstruction(match, options.matchContext),
      contents,
      tools: CRICKET_TOOL_DECLARATIONS,
      toolExecutor: (name, args) => executeCricketTool(name, args, { userId, matchId }),
      temperature: 0.3,
      maxOutputTokens: 500,
      onToken: options.onToken,
    });
    const answer = sanitizeAiMarkdown(rawAnswer);

    const { tUser, tModel, updatedHistory } = buildInMemoryUpdatedHistory(
      orderedHistory,
      question,
      answer,
      maxMessages
    );

    await prisma.askMessage.createMany({
      data: [
        { matchId, userId, role: 'user', content: question, createdAt: tUser },
        { matchId, userId, role: 'model', content: answer, createdAt: tModel },
      ],
    });

    return {
      matchId,
      answer,
      provider,
      toolsUsed,
      grounded: true,
      history: updatedHistory,
    };
  } catch (err) {
    if (err?.statusCode === 429 || err?.code === 'AI_RATE_LIMITED') {
      throw createHttpError(
        429,
        'AI assistant is temporarily busy (rate limit reached). Please wait a few seconds and try again.'
      );
    }
    if (err?.statusCode === 504 || err?.code === 'AI_TIMEOUT') {
      throw createHttpError(
        504,
        'AI assistant timed out while analyzing the match. Please try again.'
      );
    }
    throw createHttpError(
      503,
      'AI assistant is temporarily unavailable. Please try again shortly.'
    );
  }
}
