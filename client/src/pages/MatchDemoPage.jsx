import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Radio, RefreshCw, WifiOff } from 'lucide-react';
import Button from '../components/ui/Button';
import Loading from '../components/common/Loading';
import ErrorState from '../components/common/ErrorState';
import { fetchMatchSnapshot } from '../services/matchService';
import { useMatchWebSocket } from '../hooks/useMatchWebSocket';
import {
  applyBallToScoreboard,
  mergeBallsDeduplicated,
} from '../utils/scoreboard';

const STATUS_BADGE = {
  LIVE: {
    label: 'LIVE',
    classes: 'border-emerald-700/60 bg-emerald-950/80 text-emerald-400',
    dot: 'bg-emerald-400 animate-pulse',
    Icon: Radio,
  },
  RECONNECTING: {
    label: 'RECONNECTING',
    classes: 'border-amber-700/60 bg-amber-950/60 text-amber-300',
    dot: 'bg-amber-400 animate-pulse',
    Icon: RefreshCw,
  },
  DISCONNECTED: {
    label: 'DISCONNECTED',
    classes: 'border-red-800/60 bg-red-950/50 text-red-300',
    dot: 'bg-red-400',
    Icon: WifiOff,
  },
};

function getBallBadge(ball) {
  if (ball.isWicket) {
    return { text: 'W', classes: 'border-red-700/70 bg-red-950/70 text-red-300' };
  }
  if (!ball.isLegal) {
    return { text: `${ball.runs}EX`, classes: 'border-amber-700/70 bg-amber-950/60 text-amber-300' };
  }
  if (ball.runs === 6) {
    return { text: '6', classes: 'border-emerald-600/80 bg-emerald-900/70 text-emerald-200' };
  }
  if (ball.runs === 4) {
    return { text: '4', classes: 'border-emerald-700/70 bg-emerald-950/70 text-emerald-300' };
  }
  if (ball.runs === 0) {
    return { text: '•', classes: 'border-zinc-700 bg-zinc-900 text-zinc-400' };
  }
  return { text: String(ball.runs), classes: 'border-zinc-700 bg-zinc-900 text-zinc-200' };
}

function describeBall(ball) {
  if (ball.isWicket) return 'Wicket! Batter dismissed.';
  if (!ball.isLegal) return `Extra delivery (${ball.runs} run${ball.runs === 1 ? '' : 's'}).`;
  if (ball.runs === 6) return 'Maximum! Six runs.';
  if (ball.runs === 4) return 'Boundary! Four runs.';
  if (ball.runs === 0) return 'Dot ball. No run.';
  return `${ball.runs} run${ball.runs === 1 ? '' : 's'} scored.`;
}

export default function MatchDemoPage() {
  const [match, setMatch] = useState(null);
  const [scoreboard, setScoreboard] = useState(null);
  const [balls, setBalls] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await fetchMatchSnapshot('demo');
      setMatch(data.match);
      setScoreboard(data.scoreboard);
      setBalls(mergeBallsDeduplicated([], data.balls || []));
    } catch (err) {
      setError(
        err?.response?.data?.message ||
          err?.message ||
          'Could not load live match data from the server.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSnapshot();
  }, [loadSnapshot]);

  const handleIncomingBall = useCallback((ball) => {
    setScoreboard((prev) => (prev ? applyBallToScoreboard(prev, ball) : prev));
    setBalls((prev) => mergeBallsDeduplicated(prev, [ball]));
  }, []);

  const { connectionStatus } = useMatchWebSocket({
    matchId: match?.id || '',
    initialSeq: scoreboard?.lastSeq ?? 0,
    enabled: Boolean(match && !loading && !error),
    onBall: handleIncomingBall,
  });

  const badge = STATUS_BADGE[connectionStatus] || STATUS_BADGE.DISCONNECTED;
  const StatusIcon = badge.Icon;
  const orderedFeed = [...balls].sort((a, b) => b.seq - a.seq);
  const battingTeam =
    scoreboard?.innings === 2 ? match?.teamB || 'Team B' : match?.teamA || 'Team A';

  return (
    <section className="mx-auto max-w-4xl px-4 sm:px-6 py-10 sm:py-14 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button to="/" variant="ghost" size="sm" className="-ml-2">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Home
        </Button>

        <div
          role="status"
          aria-live="polite"
          className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold tracking-wide ${badge.classes}`}
        >
          <span className={`h-2 w-2 rounded-full ${badge.dot}`} aria-hidden="true" />
          <StatusIcon className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{badge.label}</span>
        </div>
      </div>

      {loading && (
        <div className="rounded-xl border border-zinc-800 bg-[#111614] p-8">
          <Loading label="Loading live match scoreboard..." />
        </div>
      )}

      {!loading && error && (
        <ErrorState
          title="Unable to load match"
          message={error}
          onRetry={loadSnapshot}
        />
      )}

      {!loading && !error && match && scoreboard && (
        <>
          {/* Live Scoreboard Card */}
          <div className="rounded-xl border border-zinc-800 bg-[#111614] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/90 bg-[#141a17] px-5 py-3.5">
              <div>
                <h1 className="text-base sm:text-lg font-semibold text-white">
                  {match.title}
                </h1>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Innings {scoreboard.innings} • Match Status: {scoreboard.status}
                </p>
              </div>
              <span className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-300 tabular-nums">
                Seq #{scoreboard.lastSeq}
              </span>
            </div>

            <div className="p-5 sm:p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                    Batting Now
                  </p>
                  <p className="mt-1 text-xl sm:text-2xl font-semibold text-white">
                    {battingTeam}
                  </p>
                </div>

                <div className="sm:text-right">
                  <p className="text-3xl sm:text-4xl font-bold tabular-nums text-white">
                    {scoreboard.runs}/{scoreboard.wickets}
                  </p>
                  <p className="mt-1 text-sm tabular-nums text-zinc-400">
                    {scoreboard.overs} overs • Extras: {scoreboard.extras}
                  </p>
                </div>
              </div>

              {scoreboard.innings === 2 && scoreboard.target !== null && (
                <div className="rounded-lg border border-emerald-900/60 bg-emerald-950/30 px-4 py-2.5 text-sm text-emerald-300 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Target: <strong className="text-white">{scoreboard.target}</strong>
                  </span>
                  {scoreboard.runs < scoreboard.target ? (
                    <span className="tabular-nums">
                      Need {scoreboard.target - scoreboard.runs} runs
                    </span>
                  ) : (
                    <span className="font-semibold text-emerald-200">Target achieved</span>
                  )}
                </div>
              )}

              {scoreboard.innings1Summary && (
                <div className="border-t border-zinc-800/80 pt-3 text-xs text-zinc-400 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    1st Innings ({match.teamA}):{' '}
                    <strong className="text-zinc-200">
                      {scoreboard.innings1Summary.runs}/{scoreboard.innings1Summary.wickets}
                    </strong>{' '}
                    ({scoreboard.innings1Summary.overs} ov)
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Ball-by-Ball Feed */}
          <div className="rounded-xl border border-zinc-800 bg-[#111614] overflow-hidden">
            <div className="flex items-center justify-between border-b border-zinc-800/90 px-5 py-3.5">
              <h2 className="text-sm sm:text-base font-semibold text-white">
                Ball-by-Ball Feed
              </h2>
              <span className="text-xs text-zinc-400 tabular-nums">
                {balls.length} {balls.length === 1 ? 'delivery' : 'deliveries'}
              </span>
            </div>

            {orderedFeed.length === 0 ? (
              <div className="p-8 text-center text-sm text-zinc-400">
                Waiting for the first delivery from the match engine...
              </div>
            ) : (
              <ul className="divide-y divide-zinc-800/70 max-h-[420px] overflow-y-auto">
                {orderedFeed.map((ball) => {
                  const ballBadge = getBallBadge(ball);
                  return (
                    <li
                      key={`${ball.matchId}-${ball.seq}`}
                      className="flex items-center justify-between gap-4 px-5 py-3.5 hover:bg-zinc-900/40"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <span
                          className={`inline-flex h-8 w-10 shrink-0 items-center justify-center rounded-md border text-xs font-bold tabular-nums ${ballBadge.classes}`}
                        >
                          {ballBadge.text}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm text-zinc-100 truncate">
                            {describeBall(ball)}
                          </p>
                          <p className="text-xs text-zinc-500 tabular-nums">
                            Innings {ball.innings} • Over {ball.over}.{ball.ballNumber} • Seq #{ball.seq}
                          </p>
                        </div>
                      </div>
                      <span className="text-xs font-medium tabular-nums text-zinc-400 shrink-0">
                        +{ball.runs}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}
