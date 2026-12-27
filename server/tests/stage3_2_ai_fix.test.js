import test from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../src/config/prisma.js';
import { generateAiConversation } from '../src/services/aiProvider.service.js';
import { resetGroqTransport, setGroqTransport } from '../src/services/groq.service.js';
import { resetGeminiTransport, setGeminiTransport } from '../src/services/gemini.service.js';
import {
  resetHighlightlyInflight,
  resetHighlightlyTransport,
  setHighlightlyTransport,
} from '../src/services/highlightly.service.js';
import { executeCricketTool } from '../src/services/cricketTools.service.js';

test.after(async () => {
  await prisma.match.deleteMany({ where: { id: 'real:stage32-compact-test' } });
  await prisma.externalApiCache.deleteMany({
    where: { cacheKey: 'highlightly:match:stage32-compact-test' },
  });
});

test.afterEach(() => {
  resetGroqTransport();
  resetGeminiTransport();
  resetHighlightlyTransport();
  resetHighlightlyInflight();
});

test('Groq HTTP 413 payload-too-large triggers Gemini fallback cleanly', async () => {
  setGroqTransport(async () => {
    const err = new Error('Request too large for model');
    err.statusCode = 413;
    err.code = 'AI_PAYLOAD_TOO_LARGE';
    err.retryable = true;
    throw err;
  });

  setGeminiTransport(async () => 'Gemini fallback handled oversized payload.');

  const result = await generateAiConversation({
    systemInstruction: 'Test system instruction',
    contents: [{ role: 'user', parts: [{ text: 'Who won?' }] }],
    tools: [],
  });

  assert.equal(result.provider, 'gemini');
  assert.match(result.text, /Gemini fallback handled oversized payload/);
});

test('get_highlightly_match_context compacts squad and stats to prevent Groq TPM overflow', async () => {
  const bigSquad = Array.from({ length: 15 }, (_, i) => ({
    id: i + 1,
    name: `Player ${i + 1}`,
    fullName: `Player Full Name ${i + 1}`,
    role: 'Batter',
    extraMetadata: { bio: 'x'.repeat(200) },
  }));

  setHighlightlyTransport(async () => ({
    status: 200,
    headers: {},
    body: {
      id: 'stage32-compact-test',
      format: 'T20',
      homeTeam: { id: 1, name: 'Team A', abbreviation: 'TA' },
      awayTeam: { id: 2, name: 'Team B', abbreviation: 'TB' },
      state: {
        description: 'Finished',
        report: 'Team A won by 5 runs',
        winningTeamId: 1,
        teams: {
          home: { score: '150/5', info: '20.0 ov' },
          away: { score: '145/8', info: '20.0 ov' },
        },
      },
      bestBatsmen: [
        {
          team: { name: 'Team A' },
          players: bigSquad.slice(0, 6).map((p) => ({
            ...p,
            statistics: { runs: 55, battingStrikeRate: 140 },
          })),
        },
      ],
      bestBowlers: [],
      squad: [{ team: { name: 'Team A' }, players: bigSquad }],
      statistics: [{ verbose: 'y'.repeat(1000) }],
    },
  }));

  // Avoid DB cache hit/write error if run offline? Note Highlightly uses DB cache,
  // so this test runs sequentially with Supabase access.
  const res = await executeCricketTool('get_highlightly_match_context', {
    matchId: 'real:stage32-compact-test',
  });

  assert.equal(res.found, true);
  assert.equal(res.match.bestBatsmen[0].players.length, 3);
  assert.equal(typeof res.match.squad[0].players[0], 'string');
  assert.equal(res.match.statistics, undefined);
});
