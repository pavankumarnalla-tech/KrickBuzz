import { useCallback, useEffect, useState } from 'react';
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

export default function PredictionsPage() {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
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
      const msg = err?.response?.data?.message || err?.message || 'Failed to load predictions.';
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
    } catch (err) {
      setError(
        err?.response?.data?.message ||
          err?.message ||
          'Could not load match data from the server.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPageData();
  }, [loadPageData]);

  useEffect(() => {
    if (!authLoading && match) {
      loadPredictionsAndLeaderboard();
    }
  }, [authLoading, match, loadPredictionsAndLeaderboard]);

  const handleIncomingBall = useCallback(
    (ball) => {
      setScoreboard((prev) => (prev ? applyBallToScoreboard(prev, ball) : prev));
      setBalls((prev) => mergeBallsDeduplicated(prev, [ball]));
      if (ball.isLegal && ball.ballNumber === 6) {
        loadPredictionsAndLeaderboard();
      }
    },
    [loadPredictionsAndLeaderboard]
  );

  const handleSubmitPrediction = useCallback(
    async ({ innings, over, bucket }) => {
      const data = await submitPrediction('demo', { innings, over, bucket });
      setMyPredictions((prev) => [...prev, data.prediction]);
      const lbRes = await fetchLeaderboard('demo');
      setLeaderboard(lbRes.leaderboard || []);
    },
    []
  );

  const { connectionStatus } = useMatchWebSocket({
    matchId: match?.id || '',
    initialSeq: scoreboard?.lastSeq ?? 0,
    enabled: Boolean(match && !loading && !error),
    onBall: handleIncomingBall,
    onReconnect: loadPredictionsAndLeaderboard,
  });

  const badge = STATUS_BADGE[connectionStatus] || STATUS_BADGE.DISCONNECTED;
  const StatusIcon = badge.Icon;
  const currentOverIndex = Math.floor((scoreboard?.legalBalls ?? 0) / 6);

  return (
    <section className="mx-auto max-w-5xl px-4 sm:px-6 py-10 sm:py-14 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button to="/" variant="ghost" size="sm" className="-ml-2">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Home
          </Button>
          <Button to="/match/demo" variant="secondary" size="sm">
            Open Live Match
          </Button>
        </div>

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
        <p className="text-xs font-semibold uppercase tracking-widest text-emerald-500">
          Match Predictions
        </p>
        <h1 className="mt-1 text-2xl sm:text-3xl font-semibold tracking-tight text-white">
          Over-by-Over Predictions &amp; Leaderboard
        </h1>
        <p className="mt-1.5 text-sm text-zinc-400">
          Predict total runs (including extras) for the upcoming over before the first ball is bowled.
        </p>
      </div>

      {loading && (
        <div className="rounded-xl border border-zinc-800 bg-[#111614] p-8">
          <Loading label="Loading match predictions..." />
        </div>
      )}

      {!loading && error && (
        <ErrorState
          title="Unable to load match"
          message={error}
          onRetry={loadPageData}
        />
      )}

      {!loading && !error && match && scoreboard && (
        <>
          {/* Selected Match Context Bar */}
          <div className="rounded-xl border border-zinc-800 bg-[#111614] px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-sm sm:text-base font-semibold text-white">
                {match.title}
              </p>
              <p className="mt-0.5 text-xs text-zinc-400">
                Cycle #{scoreboard.cycleNumber ?? 1} • Innings {scoreboard.innings} • Current Over:{' '}
                <strong className="text-zinc-200">Over {currentOverIndex + 1}</strong> ({scoreboard.overs} ov)
              </p>
            </div>
            <div className="sm:text-right">
              <p className="text-xl font-bold tabular-nums text-white">
                {scoreboard.runs}/{scoreboard.wickets}
              </p>
              <p className="text-xs text-zinc-400 tabular-nums">
                {scoreboard.innings === 2 ? match.teamB : match.teamA} Batting
              </p>
            </div>
          </div>

          {/* Predictions & Leaderboard */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <PredictionsPanel
              scoreboard={scoreboard}
              balls={balls}
              predictions={myPredictions}
              loading={predLoading}
              error={predError}
              onSubmit={handleSubmitPrediction}
              isAuthenticated={isAuthenticated}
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
