/**
 * Static demo match preview data for Phase 1.
 * Explicitly fictional teams and scores — prepared for future replacement
 * with the live /api/matches/demo endpoint.
 */
export const DEMO_MATCH_PREVIEW = {
  isDemo: true,
  matchId: 'demo',
  series: 'Krikbuzz Premier T20 — Exhibition Preview',
  venue: 'National Cricket Ground, Bengaluru',
  status: '2nd Innings • Demo Preview',
  statusNote: 'Static preview data — live WebSocket updates arrive in a future phase',
  teams: [
    {
      code: 'STR',
      name: 'Southern Strikers',
      score: '184/6',
      overs: '20.0 ov',
      isBatting: false,
    },
    {
      code: 'NTH',
      name: 'Northern Capitals',
      score: '142/4',
      overs: '15.3 ov',
      isBatting: true,
    },
  ],
  summary: 'Northern Capitals need 43 runs from 27 balls',
  runRate: '9.16 CRR • 9.56 RRR',
};
