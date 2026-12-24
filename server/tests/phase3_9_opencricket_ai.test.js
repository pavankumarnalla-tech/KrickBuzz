import test from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import {
  getCompetitionLeaderboard,
  getCompetitionStandings,
  getMatchDetails,
  getMatchScorecard,
  getOpenCricketCapabilities,
  getPlayerProfile,
  getRestrictedDeliveries,
  getRestrictedFixtures,
  getRestrictedLiveFeed,
  getTeamProfile,
  resetOpenCricketState,
  resetOpenCricketTransport,
  searchEntities,
  searchMatches,
  setOpenCricketTransport,
} from '../src/services/openCricket.service.js';
import { executeCricketTool } from '../src/services/cricketTools.service.js';
import {
  resetGeminiTransport,
  setGeminiTransport,
} from '../src/services/gemini.service.js';
import {
  resetGroqTransport,
  setGroqTransport,
} from '../src/services/groq.service.js';

let server;
let baseUrl;
const createdEmails = [];

async function signupAndLogin(name, email) {
  createdEmails.push(email);
  const password = 'StrongPassword123';

  const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password }),
  });
  assert.equal(signupRes.status, 201);

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(loginRes.status, 200);
  return loginRes.json();
}

test.before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

test.after(async () => {
  resetGroqTransport();
  resetGroqTransport();
  resetGeminiTransport();
  resetOpenCricketTransport();
  resetOpenCricketState();
  if (createdEmails.length > 0) {
    await prisma.user.deleteMany({
      where: { email: { in: createdEmails } },
    });
  }
  await prisma.$disconnect();
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('OpenCricket Starter-plan capabilities block Developer endpoints and support Starter endpoints with caching', async () => {
  resetOpenCricketState();

  const caps = getOpenCricketCapabilities();
  assert.equal(caps.plan, 'starter');
  assert.ok(caps.unavailableOnCurrentPlan.includes('/v1/live'));
  assert.ok(caps.unavailableOnCurrentPlan.includes('/v1/fixtures'));
  assert.ok(caps.unavailableOnCurrentPlan.includes('/v1/matches/{id}/deliveries'));

  let transportCalls = 0;
  setOpenCricketTransport(async ({ path }) => {
    transportCalls += 1;
    if (path === '/v1/matches') {
      return { status: 200, body: { data: [{ id: 'm1', format: 'T20' }] } };
    }
    if (path === '/v1/matches/m1') {
      return { status: 200, body: { data: { id: 'm1', venue: { name: 'MCG' } } } };
    }
    if (path === '/v1/matches/m1/scorecard') {
      return { status: 200, body: { data: { innings: [] } } };
    }
    if (path === '/v1/teams/team_1') {
      return { status: 200, body: { data: { id: 'team_1', name: 'India' } } };
    }
    if (path === '/v1/players/player_1') {
      return { status: 200, body: { data: { id: 'player_1', name: 'Virat Kohli' } } };
    }
    if (path === '/v1/search') {
      return { status: 200, body: { data: [{ type: 'player', id: 'player_1', name: 'Virat Kohli' }] } };
    }
    if (path === '/v1/competitions/comp_1/standings') {
      return { status: 200, body: { data: [{ team: 'India', points: 10 }] } };
    }
    if (path === '/v1/competitions/comp_1/leaderboard') {
      return { status: 200, body: { data: [{ player: 'Virat Kohli', runs: 450 }] } };
    }
    return { status: 404, body: { error: { message: 'Not found' } } };
  });

  // Restricted Developer endpoints must NOT call transport
  const live = await getRestrictedLiveFeed();
  const fixtures = await getRestrictedFixtures();
  const deliveries = await getRestrictedDeliveries('m1');
  assert.equal(live.available, false);
  assert.equal(live.code, 'PLAN_UPGRADE_REQUIRED');
  assert.equal(fixtures.code, 'PLAN_UPGRADE_REQUIRED');
  assert.equal(deliveries.code, 'PLAN_UPGRADE_REQUIRED');
  assert.equal(transportCalls, 0);

  // Supported Starter endpoints
  const matches = await searchMatches({ team: 'India' });
  assert.equal(matches.available, true);
  assert.equal(matches.source, 'OpenCricket API');
  assert.equal(matches.dataType, 'historical');

  // Cached repeat call must not increment transportCalls
  const matchesCached = await searchMatches({ team: 'India' });
  assert.equal(matchesCached.cached, true);
  assert.equal(transportCalls, 1);

  await getMatchDetails('m1');
  await getMatchScorecard('m1');
  await getTeamProfile('team_1');
  await getPlayerProfile('player_1');
  await searchEntities('Virat');
  await getCompetitionStandings('comp_1');
  await getCompetitionLeaderboard('comp_1');
  assert.equal(transportCalls, 8);

  resetOpenCricketTransport();
  resetOpenCricketState();
});

test('OpenCricket handles 401, 403, 404, 429, and 10 req/min rate limit safely', async () => {
  resetOpenCricketState();

  for (const [status, expectedCode] of [
    [401, 'CRICKET_API_UNAUTHORIZED'],
    [403, 'CRICKET_API_FORBIDDEN'],
    [404, 'CRICKET_NOT_FOUND'],
    [429, 'CRICKET_RATE_LIMITED'],
  ]) {
    resetOpenCricketState();
    setOpenCricketTransport(async () => ({
      status,
      body: { error: { message: `Error ${status}` } },
    }));
    await assert.rejects(
      () => getMatchDetails('m-err'),
      (err) => err?.statusCode === status && err?.code === expectedCode
    );
  }

  // Client-side 10 requests/minute Starter rate limit
  resetOpenCricketState();
  setOpenCricketTransport(async () => ({ status: 200, body: { data: [] } }));
  for (let i = 0; i < 10; i++) {
    await searchMatches({ team: `Team${i}` });
  }
  await assert.rejects(
    () => searchMatches({ team: 'Team11' }),
    (err) => err?.statusCode === 429 && err?.code === 'CRICKET_RATE_LIMITED'
  );

  resetOpenCricketTransport();
  resetOpenCricketState();
});

test('Live OpenCricket API authentication and Starter endpoints succeed with configured CRICKET_API_KEY', async () => {
  resetOpenCricketState();
  resetOpenCricketTransport();

  const searchRes = await searchEntities('India', { limit: 2 });
  assert.equal(searchRes.available, true);
  assert.ok(Array.isArray(searchRes.data));
  assert.ok(searchRes.data.length > 0);

  const matchRes = await searchMatches({ limit: 1 });
  assert.equal(matchRes.available, true);
  assert.ok(Array.isArray(matchRes.data));
  assert.ok(matchRes.data.length > 0);
});

test('Gemini conversational AI answers general cricket questions, calls OpenCricket tools dynamically, and blocks unallowlisted tools', async () => {
  resetOpenCricketState();

  await assert.rejects(
    () => executeCricketTool('run_arbitrary_sql', { sql: 'SELECT 1' }),
    (err) => err?.code === 'TOOL_NOT_ALLOWED'
  );

  setOpenCricketTransport(async ({ path }) => {
    if (path === '/v1/search') {
      return {
        status: 200,
        body: { data: [{ type: 'team', id: 'team_cs_india', name: 'India', matches: 1046 }] },
      };
    }
    return { status: 404, body: {} };
  });

  // Force fallback to Gemini transport for this Gemini conversational AI test
  setGroqTransport(async () => {
    const err = new Error('Simulated Groq unavailable');
    err.statusCode = 503;
    err.retryable = true;
    throw err;
  });

  setGeminiTransport(async ({ body }) => {
    const lastPart = body.contents[body.contents.length - 1]?.parts?.[0];
    if (lastPart?.text === 'What is the LBW rule in cricket?') {
      return 'LBW (Leg Before Wicket) occurs when the ball hits the batter’s body and would have gone on to hit the stumps, subject to pitching and impact rules.';
    }
    if (lastPart?.text === 'Find India in OpenCricket') {
      return {
        candidates: [
          {
            content: {
              role: 'model',
              parts: [
                {
                  functionCall: {
                    name: 'search_cricket_players',
                    args: { query: 'India', type: 'team' },
                  },
                },
              ],
            },
          },
        ],
      };
    }
    if (lastPart?.functionResponse) {
      const first = lastPart.functionResponse.response.result.data[0];
      return `OpenCricket lists ${first.name} (${first.id}) with ${first.matches} historical matches.`;
    }
    return 'Answer.';
  });

  const user = await signupAndLogin('OpenCricketUser', `oc.user.${Date.now()}@example.com`);

  // 1. General cricket knowledge (no tool call)
  const generalRes = await fetch(`${baseUrl}/api/matches/demo/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
    body: JSON.stringify({ question: 'What is the LBW rule in cricket?' }),
  });
  assert.equal(generalRes.status, 200);
  const generalBody = await generalRes.json();
  assert.match(generalBody.answer, /Leg Before Wicket/i);
  assert.deepEqual(generalBody.toolsUsed, []);

  // 2. Dynamic OpenCricket tool call
  const toolRes = await fetch(`${baseUrl}/api/matches/demo/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
    body: JSON.stringify({ question: 'Find India in OpenCricket' }),
  });
  assert.equal(toolRes.status, 200);
  const toolBody = await toolRes.json();
  assert.match(toolBody.answer, /1046 historical matches/);
  assert.ok(toolBody.toolsUsed.includes('search_cricket_players'));

  // 3. Demo simulator isolation: OpenCricket queries do not persist external teams/matches into local Match/Ball tables
  const externalMatchRow = await prisma.match.findUnique({ where: { id: 'team_cs_india' } });
  assert.equal(externalMatchRow, null);

  resetGroqTransport();
  resetGeminiTransport();
  resetOpenCricketTransport();
  resetOpenCricketState();
});
