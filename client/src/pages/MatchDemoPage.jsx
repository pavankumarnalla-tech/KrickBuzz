import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Radio, RefreshCw, WifiOff } from 'lucide-react';
import Button from '../components/ui/Button';
import Loading from '../components/common/Loading';
import ErrorState from '../components/common/ErrorState';
import { fetchMatchSnapshot } from '../services/matchService';
import {
  fetchLeaderboard,
  fetchMyPredictions,
  submitPrediction,
} from '../services/predictionService';
import { fetchChatHistory, sendChatMessage } from '../services/chatService';
import {
  askMatch,
  clearAskHistory,
  fetchAskHistory,
  fetchMatchCommentaries,
} from '../services/aiService';
import { useAuth } from '../context/AuthContext';
import { useMatchWebSocket } from '../hooks/useMatchWebSocket';
import ChatPanel from '../components/match/ChatPanel';
import CommentaryPanel from '../components/match/CommentaryPanel';
import AskMatchPanel from '../components/match/AskMatchPanel';
import PredictionsPanel from '../components/match/PredictionsPanel';
import LeaderboardPanel from '../components/match/LeaderboardPanel';
import {
  applyBallToScoreboard,
  mergeBallsDeduplicated,
} from '../utils/scoreboard';
import { mergeChatMessagesDeduplicated } from '../utils/chat';
import { mergeCommentariesDeduplicated } from '../utils/commentary';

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
  const { user } = useAuth();
  const [match, setMatch] = useState(null);
  const [scoreboard, setScoreboard] = useState(null);
  const [currentActors, setCurrentActors] = useState(null);
  const [balls, setBalls] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [chatMessages, setChatMessages] = useState([]);
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState('');

  const [commentaries, setCommentaries] = useState([]);
  const [commLoading, setCommLoading] = useState(false);
  const [commError, setCommError] = useState('');

  const [myPredictions, setMyPredictions] = useState([]);
  const [predLoading, setPredLoading] = useState(false);
  const [predError, setPredError] = useState('');

  const [leaderboard, setLeaderboard] = useState([]);
  const [lbLoading, setLbLoading] = useState(false);
  const [lbError, setLbError] = useState('');

  const askStorageKey = user?.id ? `krikbuzz_ask_history:${user.id}:demo` : null;
  const [askHistory, setAskHistory] = useState([]);
  const [askHistoryLoading, setAskHistoryLoading] = useState(false);

  const loadAskHistory = useCallback(async () => {
    if (!askStorageKey) return;
    setAskHistoryLoading(true);
    try {
      const res = await fetchAskHistory('demo');
      const serverHistory = res?.history || [];
      if (serverHistory.length > 0) {
        setAskHistory(serverHistory);
        localStorage.setItem(askStorageKey, JSON.stringify(serverHistory));
      } else {
        const cached = localStorage.getItem(askStorageKey);
        if (cached) {
          setAskHistory(JSON.parse(cached));
        } else {
          setAskHistory([]);
        }
      }
    } catch {
      try {
        const cached = localStorage.getItem(askStorageKey);
        if (cached) setAskHistory(JSON.parse(cached));
      } catch {
        // ignore storage errors
      }
    } finally {
      setAskHistoryLoading(false);
    }
  }, [askStorageKey]);

  const loadCommentaries = useCallback(async () => {
    setCommLoading(true);
    setCommError('');
    try {
      const res = await fetchMatchCommentaries('demo');
      setCommentaries((prev) =>
        mergeCommentariesDeduplicated(prev, res.commentaries || [])
      );
    } catch (err) {
      setCommError(
        err?.response?.data?.message || err?.message || 'Failed to load AI commentary.'
      );
    } finally {
      setCommLoading(false);
    }
  }, []);

  const loadChatHistory = useCallback(async () => {
    setChatLoading(true);
    setChatError('');
    try {
      const res = await fetchChatHistory('demo');
      setChatMessages((prev) =>
        mergeChatMessagesDeduplicated(prev, res.messages || [])
      );
    } catch (err) {
      setChatError(
        err?.response?.data?.message || err?.message || 'Failed to load chat.'
      );
    } finally {
      setChatLoading(false);
    }
  }, []);

  const refreshCurrentActors = useCallback(async () => {
    try {
      const data = await fetchMatchSnapshot('demo');
      if (data?.currentActors) {
        setCurrentActors(data.currentActors);
      }
    } catch {
      // Non-blocking refresh; existing actors remain visible
    }
  }, []);

  const loadPredictionsAndLeaderboard = useCallback(async () => {
    setPredLoading(true);
    setPredError('');
    setLbLoading(true);
    setLbError('');
    try {
      const [predRes, lbRes] = await Promise.all([
        fetchMyPredictions('demo'),
        fetchLeaderboard('demo'),
      ]);
      setMyPredictions(predRes.predictions || []);
      setLeaderboard(lbRes.leaderboard || []);
    } catch (err) {
      const msg =
        err?.response?.data?.message || err?.message || 'Failed to load predictions.';
      setPredError(msg);
      setLbError(msg);
    } finally {
      setPredLoading(false);
      setLbLoading(false);
    }
  }, []);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await fetchMatchSnapshot('demo');
      setMatch(data.match);
      setScoreboard(data.scoreboard);
      setCurrentActors(data.currentActors || null);
      setBalls(mergeBallsDeduplicated([], data.balls || []));
      loadChatHistory();
      loadCommentaries();
      loadAskHistory();
      loadPredictionsAndLeaderboard();
    } catch (err) {
      setError(
        err?.response?.data?.message ||
          err?.message ||
          'Could not load live match data from the server.'
      );
    } finally {
      setLoading(false);
    }
  }, [
    loadChatHistory,
    loadCommentaries,
    loadAskHistory,
    loadPredictionsAndLeaderboard,
  ]);

  useEffect(() => {
    loadSnapshot();
  }, [loadSnapshot]);

  const handleIncomingBall = useCallback(
    (ball) => {
      setScoreboard((prev) => (prev ? applyBallToScoreboard(prev, ball) : prev));
      setBalls((prev) => mergeBallsDeduplicated(prev, [ball]));
      refreshCurrentActors();
      if (ball?.isLegal && ball?.ballNumber === 6) {
        loadPredictionsAndLeaderboard();
      }
    },
    [refreshCurrentActors, loadPredictionsAndLeaderboard]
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

  const handleIncomingChat = useCallback((chatMsg) => {
    setChatMessages((prev) => mergeChatMessagesDeduplicated(prev, [chatMsg]));
  }, []);

  const handleIncomingCommentary = useCallback((commentary) => {
    setCommentaries((prev) => mergeCommentariesDeduplicated(prev, [commentary]));
  }, []);

  const handleSendChat = useCallback(async ({ text, clientMessageId }) => {
    const res = await sendChatMessage('demo', { text, clientMessageId });
    if (res?.message) {
      setChatMessages((prev) => mergeChatMessagesDeduplicated(prev, [res.message]));
    }
  }, []);

  const handleAskMatch = useCallback(
    async (question) => {
      const matchContext = match
        ? {
            matchId: match.id,
            title: match.title,
            teamA: match.teamA,
            teamB: match.teamB,
            innings: scoreboard?.innings ?? 1,
            battingTeam:
              scoreboard?.innings === 2 ? match.teamB : match.teamA,
          }
        : null;
      const res = await askMatch('demo', question, matchContext);
      if (Array.isArray(res?.history)) {
        setAskHistory(res.history);
        if (askStorageKey) {
          localStorage.setItem(askStorageKey, JSON.stringify(res.history));
        }
      }
      return res;
    },
    [askStorageKey, match, scoreboard?.innings]
  );

  const handleClearAskHistory = useCallback(async () => {
    await clearAskHistory('demo');
    setAskHistory([]);
    if (askStorageKey) {
      localStorage.removeItem(askStorageKey);
    }
  }, [askStorageKey]);

  const handleReconnectSync = useCallback(() => {
    refreshCurrentActors();
    loadChatHistory();
    loadCommentaries();
  }, [refreshCurrentActors, loadChatHistory, loadCommentaries]);

  const { connectionStatus } = useMatchWebSocket({
    matchId: match?.id || '',
    initialSeq: scoreboard?.lastSeq ?? 0,
    enabled: Boolean(match && !loading && !error),
    onBall: handleIncomingBall,
    onChat: handleIncomingChat,
    onCommentary: handleIncomingCommentary,
    onReconnect: handleReconnectSync,
  });

  const badge = STATUS_BADGE[connectionStatus] || STATUS_BADGE.DISCONNECTED;
  const StatusIcon = badge.Icon;
  const orderedFeed = [...balls].sort((a, b) => b.seq - a.seq);
  const battingTeam =
    scoreboard?.innings === 2 ? match?.teamB || 'Team B' : match?.teamA || 'Team A';

  return (
    <section className="mx-auto max-w-6xl px-4 sm:px-6 py-8 sm:py-10 lg:py-6 lg:h-full lg:flex lg:flex-col lg:overflow-hidden space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 lg:shrink-0">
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
        <div className="flex flex-col gap-6 lg:grid lg:grid-cols-12 lg:gap-6 lg:flex-1 lg:min-h-0 lg:overflow-hidden">
          {/* Left Column: Demo Match Summary & Ball-by-Ball Feed */}
          <div className="contents lg:block lg:col-span-4 lg:space-y-4 lg:h-full lg:min-h-0 lg:overflow-y-auto lg:pr-2">
            <div className="order-7 lg:order-none min-w-0 rounded-xl border border-emerald-700 bg-emerald-950/25 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-semibold uppercase tracking-wider text-emerald-400">
                  Simulated Demo Match
                </span>
                <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-zinc-300">
                  T20 • #demo
                </span>
              </div>
              <p className="text-sm font-semibold text-white">{match.title}</p>
              <div className="flex items-center justify-between text-xs text-zinc-300">
                <span>{battingTeam}</span>
                <span className="font-bold tabular-nums text-white">
                  {scoreboard.runs}/{scoreboard.wickets} ({scoreboard.overs} ov)
                </span>
              </div>
              <p className="text-[11px] text-zinc-400">
                Innings {scoreboard.innings} • {scoreboard.status} • Seq #{scoreboard.lastSeq}
              </p>
            </div>

            {/* Ball-by-Ball Feed */}
            <div className="order-2 lg:order-none min-w-0 rounded-xl border border-zinc-800 bg-[#111614] overflow-hidden">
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
                <ul className="divide-y divide-zinc-800/70 max-h-[420px] overflow-y-auto lg:max-h-none lg:overflow-visible">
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
          </div>

          {/* Right Column: Scoreboard, Predictions, AI & Chat */}
          <div className="contents lg:block lg:col-span-8 lg:space-y-6 lg:h-full lg:min-h-0 lg:overflow-y-auto lg:pr-2">
            {/* Live Scoreboard Card */}
            <div className="order-1 lg:order-none min-w-0 rounded-xl border border-zinc-800 bg-[#111614] overflow-hidden">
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

              {/* Active Demo Players */}
              <div className="border-t border-zinc-800/80 pt-4">
                <div className="flex items-center justify-between mb-2.5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Active Players (Fictional Demo)
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {/* Striker */}
                  <div className="rounded-lg border border-emerald-900/50 bg-[#0d1210] px-3.5 py-2.5">
                    <p className="text-[11px] font-medium uppercase tracking-wider text-emerald-400">
                      Striker *
                    </p>
                    {currentActors?.striker ? (
                      <>
                        <p className="mt-0.5 text-sm font-semibold text-white truncate">
                          {currentActors.striker.name}
                        </p>
                        <p className="mt-1 text-xs text-zinc-400 tabular-nums">
                          <strong className="text-zinc-200">
                            {currentActors.striker.batting.runs}
                          </strong>
                          ({currentActors.striker.batting.ballsFaced}) • 4s:{' '}
                          {currentActors.striker.batting.fours} • 6s:{' '}
                          {currentActors.striker.batting.sixes} • SR:{' '}
                          {currentActors.striker.batting.strikeRate}
                        </p>
                      </>
                    ) : (
                      <p className="mt-1 text-xs text-zinc-500">Not available</p>
                    )}
                  </div>

                  {/* Non-Striker */}
                  <div className="rounded-lg border border-zinc-800/80 bg-[#0d1210] px-3.5 py-2.5">
                    <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                      Non-Striker
                    </p>
                    {currentActors?.nonStriker ? (
                      <>
                        <p className="mt-0.5 text-sm font-semibold text-white truncate">
                          {currentActors.nonStriker.name}
                        </p>
                        <p className="mt-1 text-xs text-zinc-400 tabular-nums">
                          <strong className="text-zinc-200">
                            {currentActors.nonStriker.batting.runs}
                          </strong>
                          ({currentActors.nonStriker.batting.ballsFaced}) • 4s:{' '}
                          {currentActors.nonStriker.batting.fours} • 6s:{' '}
                          {currentActors.nonStriker.batting.sixes} • SR:{' '}
                          {currentActors.nonStriker.batting.strikeRate}
                        </p>
                      </>
                    ) : (
                      <p className="mt-1 text-xs text-zinc-500">Not available</p>
                    )}
                  </div>

                  {/* Current Bowler */}
                  <div className="rounded-lg border border-zinc-800/80 bg-[#0d1210] px-3.5 py-2.5">
                    <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                      Bowler
                    </p>
                    {currentActors?.bowler ? (
                      <>
                        <p className="mt-0.5 text-sm font-semibold text-white truncate">
                          {currentActors.bowler.name}
                        </p>
                        <p className="mt-1 text-xs text-zinc-400 tabular-nums">
                          {currentActors.bowler.bowling.overs}-
                          {currentActors.bowler.bowling.runsConceded}-
                          <strong className="text-zinc-200">
                            {currentActors.bowler.bowling.wicketsTaken}
                          </strong>{' '}
                          • Econ: {currentActors.bowler.bowling.economy}
                        </p>
                      </>
                    ) : (
                      <p className="mt-1 text-xs text-zinc-500">Not available</p>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Demo Over Predictions & Leaderboard */}
          <div className="order-6 lg:order-none min-w-0 grid grid-cols-1 lg:grid-cols-2 gap-6">
            <PredictionsPanel
              scoreboard={scoreboard}
              balls={balls}
              predictions={myPredictions}
              loading={predLoading}
              error={predError}
              onSubmit={handleSubmitPrediction}
            />
            <LeaderboardPanel
              leaderboard={leaderboard}
              loading={lbLoading}
              error={lbError}
              onRefresh={loadPredictionsAndLeaderboard}
            />
          </div>

          {/* AI Commentary & Ask the Match */}
          <div className="contents lg:grid lg:grid-cols-2 lg:gap-6">
            <div className="order-3 lg:order-none min-w-0">
              <CommentaryPanel
                commentaries={commentaries}
                loading={commLoading}
                error={commError}
              />
            </div>
            <div className="order-5 lg:order-none min-w-0">
              <AskMatchPanel
                history={askHistory}
                loadingHistory={askHistoryLoading}
                onAsk={handleAskMatch}
                onClear={handleClearAskHistory}
              />
            </div>
          </div>

            {/* Live Match Chat */}
            <div className="order-4 lg:order-none min-w-0">
              <ChatPanel
                messages={chatMessages}
                loading={chatLoading}
                error={chatError}
                onSend={handleSendChat}
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
