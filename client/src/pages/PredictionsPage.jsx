import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Radio, RefreshCw, WifiOff } from 'lucide-react';
import Button from '../components/ui/Button';
import Loading from '../components/common/Loading';
import ErrorState from '../components/common/ErrorState';
import PredictionsPanel from '../components/match/PredictionsPanel';
import LeaderboardPanel from '../components/match/LeaderboardPanel';
import { useAuth } from '../context/AuthContext';
import { fetchMatchSnapshot } from '../services/matchService';
import {
  fetchLeaderboard,
  fetchMyPredictions,
  submitPrediction,
} from '../services/predictionService';
import { useMatchWebSocket } from '../hooks/useMatchWebSocket';
import {
  applyBallToScoreboard,
  mergeBallsDeduplicated,
} from '../utils/scoreboard';

const STATUS_BADGE = {
  LIVE: {
    label: 'WS: CONNECTED',
    classes: 'border-emerald-700/60 bg-emerald-950/80 text-emerald-400',
    dot: 'bg-emerald-400 animate-pulse',
    Icon: Radio,
  },
  RECONNECTING: {
    label: 'WS: RECONNECTING',
    classes: 'border-amber-700/60 bg-amber-950/60 text-amber-300',
    dot: 'bg-amber-400 animate-pulse',
    Icon: RefreshCw,
  },
  DISCONNECTED: {
    label: 'WS: DISCONNECTED',
    classes: 'border-red-800/60 bg-red-950/50 text-red-300',
    dot: 'bg-red-400',
    Icon: WifiOff,
  },
};

export default function PredictionsPage() {
  const { isAuthenticated, isLoading: authLoading, token } = useAuth();
  const [match, setMatch] = useState(null);
  const [scoreboard, setScoreboard] = useState(null);
  const [balls, setBalls] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [myPredictions, setMyPredictions] = useState([]);
  const [predLoading, setPredLoading] = useState(false);
  const [predError, setPredError] = useState('');

  const [leaderboard, setLeaderboard] = useState([]);
  const [lbLoading, setLbLoading] = useState(false);
  const [lbError, setLbError] = useState('');
  const reconnectSyncRef = useRef(null);

  const loadPredictionsAndLeaderboard = useCallback(async () => {
    setLbLoading(true);
    setLbError('');
    if (isAuthenticated) {
      setPredLoading(true);
      setPredError('');
    } else {
      setMyPredictions([]);
      setPredError('');
      setPredLoading(false);
    }

    try {
      const lbPromise = fetchLeaderboard('demo');
      const predPromise = isAuthenticated
        ? fetchMyPredictions('demo')
        : Promise.resolve({ predictions: [] });

      const [lbRes, predRes] = await Promise.all([lbPromise, predPromise]);
      setLeaderboard(lbRes.leaderboard || []);
      setMyPredictions(predRes.predictions || []);
    } catch (err) {
      const msg =
        err?.response?.data?.message || err?.message || 'Failed to load predictions.';
      setLbError(msg);
      if (isAuthenticated) {
        setPredError(msg);
      }
    } finally {
      setPredLoading(false);
      setLbLoading(false);
    }
  }, [isAuthenticated]);

  const loadPageData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await fetchMatchSnapshot('demo');
      setMatch(data.match);
      setScoreboard(data.scoreboard);
      setBalls(mergeBallsDeduplicated([], data.balls || []));
      loadPredictionsAndLeaderboard();
    } catch (err) {
      setError(
        err?.response?.data?.message ||
          err?.message ||
          'Could not load demo match data for predictions.'
      );
    } finally {
      setLoading(false);
    }
  }, [loadPredictionsAndLeaderboard]);

  useEffect(() => {
    loadPageData();
  }, [loadPageData]);

  const handleIncomingBall = useCallback(
    (ball) => {
      setScoreboard((prev) => (prev ? applyBallToScoreboard(prev, ball) : prev));
      setBalls((prev) => mergeBallsDeduplicated(prev, [ball]));
      if (ball?.isLegal && ball?.ballNumber === 6) {
        loadPredictionsAndLeaderboard();
      }
    },
    [loadPredictionsAndLeaderboard]
  );

  const handleSubmitPrediction = useCallback(
    async ({ innings, over, bucket }) => {
      const res = await submitPrediction('demo', { innings, over, bucket });
      if (res?.prediction) {
        setMyPredictions((prev) => [...prev, res.prediction]);
      }
      loadPredictionsAndLeaderboard();
    },
    [loadPredictionsAndLeaderboard]
  );

  const handleReconnectSync = useCallback(async () => {
    if (reconnectSyncRef.current) {
      return reconnectSyncRef.current;
    }

    const syncPromise = (async () => {
      try {
        const [data] = await Promise.all([
          fetchMatchSnapshot('demo'),
          loadPredictionsAndLeaderboard(),
        ]);
        if (data?.match) {
          setMatch(data.match);
        }
        if (data?.scoreboard) {
          setScoreboard((prev) =>
            prev && (prev.lastSeq ?? 0) > (data.scoreboard?.lastSeq ?? 0)
              ? prev
              : data.scoreboard
          );
        }
        if (Array.isArray(data?.balls)) {
          setBalls((prev) => mergeBallsDeduplicated(prev, data.balls));
        }
      } catch {
        // Non-blocking reconnect sync; active WebSocket remains open
      } finally {
        reconnectSyncRef.current = null;
      }
    })();

    reconnectSyncRef.current = syncPromise;
    return syncPromise;
  }, [loadPredictionsAndLeaderboard]);

  const wsEnabled = Boolean(match && token && !loading && !error);
  const { connectionStatus, wsDiagnostics } = useMatchWebSocket({
    matchId: match?.id || '',
    token,
    initialSeq: scoreboard?.lastSeq ?? 0,
    enabled: Boolean(match && token && !loading && !error),
    onBall: handleIncomingBall,
    onReconnect: handleReconnectSync,
  });

  const showGuestLiveNotice = !authLoading && !isAuthenticated;
  const badge = showGuestLiveNotice
    ? {
        label: 'Sign in for live updates',
        classes: 'border-zinc-700/70 bg-zinc-900/80 text-zinc-300',
        dot: 'bg-zinc-400',
        Icon: WifiOff,
      }
    : STATUS_BADGE[connectionStatus] || STATUS_BADGE.DISCONNECTED;
  const StatusIcon = badge.Icon;
  const battingTeam =
    scoreboard?.innings === 2 ? match?.teamB || 'Team B' : match?.teamA || 'Team A';
  const currentOver = Math.floor((scoreboard?.legalBalls ?? 0) / 6);

  return (
    <section className="mx-auto max-w-6xl px-4 sm:px-6 py-8 sm:py-12 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button to="/match/demo" variant="ghost" size="sm" className="-ml-2">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Live Match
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

      <div>
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
          Demo Match Predictions &amp; Leaderboard
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Predict total runs for upcoming overs (0–5, 6–10, 11+) and track live standings.
        </p>
        <p className="mt-2 text-xs font-mono text-zinc-400 break-all">
          WS Diag: status={connectionStatus} • enabled={String(wsEnabled)} • token=
          {token ? 'present' : 'missing'} • event={wsDiagnostics.lastEvent} • target=
          {wsDiagnostics.wsUrl || 'none'}
          {wsDiagnostics.lastCloseCode !== null ? ` • close=${wsDiagnostics.lastCloseCode}` : ''}
          {wsDiagnostics.lastError ? ` • err=${wsDiagnostics.lastError}` : ''}
        </p>
      </div>

      {loading && (
        <div className="rounded-xl border border-zinc-800 bg-[#111614] p-8">
          <Loading label="Loading live match predictions..." />
        </div>
      )}

      {!loading && error && (
        <ErrorState
          title="Unable to load predictions"
          message={error}
          onRetry={loadPageData}
        />
      )}

      {!loading && !error && match && scoreboard && (
        <>
          <div className="rounded-xl border border-zinc-800 bg-[#111614] px-5 py-4 flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                {match.title}
              </p>
              <p className="mt-1 text-sm text-zinc-300">
                Cycle #{scoreboard.cycleNumber ?? 1} • Innings {scoreboard.innings} •{' '}
                {battingTeam} Batting • Current Over: Over {currentOver + 1} ({scoreboard.overs} ov)
              </p>
            </div>
            <div className="text-left sm:text-right">
              <p className="text-xl sm:text-2xl font-bold tabular-nums text-white">
                {scoreboard.runs}/{scoreboard.wickets}
              </p>
              <p className="text-xs text-zinc-400 tabular-nums">Status: {scoreboard.status}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <PredictionsPanel
              scoreboard={scoreboard}
              balls={balls}
              predictions={myPredictions}
              loading={predLoading}
              error={predError}
              onSubmit={handleSubmitPrediction}
              isAuthenticated={!authLoading && isAuthenticated}
            />
            <LeaderboardPanel
              leaderboard={leaderboard}
              loading={lbLoading}
              error={lbError}
              onRefresh={loadPredictionsAndLeaderboard}
            />
          </div>
        </>
      )}
    </section>
  );
}
