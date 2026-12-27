import { useCallback, useEffect, useState } from 'react';
import { Calendar, Globe, Lock, RefreshCw, Radio } from 'lucide-react';
import Button from '../components/ui/Button';
import Loading from '../components/common/Loading';
import ErrorState from '../components/common/ErrorState';
import PredictionsPanel from '../components/match/PredictionsPanel';
import LeaderboardPanel from '../components/match/LeaderboardPanel';
import ChatPanel from '../components/match/ChatPanel';
import AskMatchPanel from '../components/match/AskMatchPanel';
import CommentaryPanel from '../components/match/CommentaryPanel';
import {
  fetchDelayedRealMatch,
  fetchRealFixtures,
} from '../services/realMatchService';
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
import { mergeChatMessagesDeduplicated } from '../utils/chat';
import { mergeCommentariesDeduplicated } from '../utils/commentary';

function formatDateTime(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString([], {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return iso;
  }
}

function getLocalTodayDate() {
  try {
    return new Date().toLocaleDateString('en-CA');
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export default function RealMatchesPage() {
  const { isAuthenticated } = useAuth();
  const [date, setDate] = useState(getLocalTodayDate);
  const [countryCode, setCountryCode] = useState('');
  const [fixtures, setFixtures] = useState([]);
  const [fixturesMeta, setFixturesMeta] = useState({
    cached: false,
    stale: false,
    staleReason: null,
    lastUpdatedAt: null,
  });
  const [loadingFixtures, setLoadingFixtures] = useState(true);
  const [fixturesError, setFixturesError] = useState('');

  const [selectedId, setSelectedId] = useState(null);
  const [selectedMeta, setSelectedMeta] = useState(null);
  const [selectedDetail, setSelectedDetail] = useState(null);
  const [detailMeta, setDetailMeta] = useState({
    available: false,
    delayed: true,
    observedAt: null,
    publishedAt: null,
    nextReleaseAt: null,
  });
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState('');

  const [predictions, setPredictions] = useState([]);
  const [loadingPredictions, setLoadingPredictions] = useState(false);
  const [predictionsError, setPredictionsError] = useState('');

  const [leaderboard, setLeaderboard] = useState([]);
  const [loadingLeaderboard, setLoadingLeaderboard] = useState(false);
  const [leaderboardError, setLeaderboardError] = useState('');

  const [chatMessages, setChatMessages] = useState([]);
  const [loadingChat, setLoadingChat] = useState(false);
  const [chatError, setChatError] = useState('');

  const [commentaries, setCommentaries] = useState([]);
  const [loadingCommentary, setLoadingCommentary] = useState(false);
  const [commentaryError, setCommentaryError] = useState('');

  const [askHistory, setAskHistory] = useState([]);
  const [loadingAskHistory, setLoadingAskHistory] = useState(false);

  const realMatchId = selectedId ? `real:${selectedId}` : '';

  const loadFixtures = useCallback(async (opts = {}) => {
    setLoadingFixtures(true);
    setFixturesError('');
    try {
      const res = await fetchRealFixtures({
        date: opts.countryCode ? undefined : (opts.date ?? date),
        countryCode: opts.countryCode ?? countryCode,
        limit: 100,
      });
      const list = res.fixtures || [];
      setFixtures(list);
      setFixturesMeta({
        cached: Boolean(res.cached),
        stale: Boolean(res.stale),
        staleReason: res.staleReason || null,
        lastUpdatedAt: res.lastUpdatedAt || null,
      });
      if (list.length > 0 && !opts.keepSelection) {
        setSelectedDetail(null);
        setSelectedMeta(list[0]);
        setSelectedId(list[0].id);
      } else if (list.length === 0) {
        setSelectedId(null);
        setSelectedMeta(null);
        setSelectedDetail(null);
      }
    } catch (err) {
      setFixturesError(
        err?.response?.data?.message ||
          err?.message ||
          'Unable to load real fixtures from Highlightly.'
      );
    } finally {
      setLoadingFixtures(false);
    }
  }, [date, countryCode]);

  const loadLeaderboardData = useCallback(async (internalId) => {
    if (!internalId) return;
    setLoadingLeaderboard(true);
    setLeaderboardError('');
    try {
      const data = await fetchLeaderboard(internalId);
      setLeaderboard(data.leaderboard || []);
    } catch (err) {
      setLeaderboardError(
        err?.response?.data?.message || 'Unable to load match leaderboard.'
      );
    } finally {
      setLoadingLeaderboard(false);
    }
  }, []);

  const loadPredictionsData = useCallback(
    async (internalId) => {
      if (!internalId || !isAuthenticated) {
        setPredictions([]);
        return;
      }
      setLoadingPredictions(true);
      setPredictionsError('');
      try {
        const data = await fetchMyPredictions(internalId);
        setPredictions(data.predictions || []);
      } catch (err) {
        setPredictionsError(
          err?.response?.data?.message || 'Unable to load your predictions.'
        );
      } finally {
        setLoadingPredictions(false);
      }
    },
    [isAuthenticated]
  );

  const loadChatData = useCallback(async (internalId) => {
    if (!internalId) return;
    setLoadingChat(true);
    setChatError('');
    try {
      const data = await fetchChatHistory(internalId);
      setChatMessages(data.messages || []);
    } catch (err) {
      setChatError(
        err?.response?.data?.message || 'Unable to load community chat.'
      );
    } finally {
      setLoadingChat(false);
    }
  }, []);

  const loadCommentaryData = useCallback(async (internalId) => {
    if (!internalId) return;
    setLoadingCommentary(true);
    setCommentaryError('');
    try {
      const data = await fetchMatchCommentaries(internalId);
      setCommentaries(data.commentaries || []);
    } catch (err) {
      setCommentaryError(
        err?.response?.data?.message || 'Unable to load AI insights.'
      );
    } finally {
      setLoadingCommentary(false);
    }
  }, []);

  const loadAskData = useCallback(
    async (internalId) => {
      if (!internalId || !isAuthenticated) {
        setAskHistory([]);
        return;
      }
      setLoadingAskHistory(true);
      try {
        const data = await fetchAskHistory(internalId);
        setAskHistory(data.history || []);
      } catch {
        setAskHistory([]);
      } finally {
        setLoadingAskHistory(false);
      }
    },
    [isAuthenticated]
  );

  const loadMatchDetail = useCallback(async (matchId) => {
    if (!matchId) return;
    setLoadingDetail(true);
    setDetailError('');
    setSelectedDetail(null);
    setDetailMeta({
      available: false,
      delayed: true,
      observedAt: null,
      publishedAt: null,
      nextReleaseAt: null,
    });
    try {
      const res = await fetchDelayedRealMatch(matchId);
      setSelectedDetail(res.available ? res.match : null);
      if (res.metadata) {
        setSelectedMeta(res.metadata);
      }
      setDetailMeta({
        available: Boolean(res.available),
        delayed: true,
        observedAt: res.observedAt || null,
        publishedAt: res.publishedAt || null,
        nextReleaseAt: res.nextReleaseAt || null,
      });
      const internalId = `real:${matchId}`;
      await Promise.all([
        loadLeaderboardData(internalId),
        loadPredictionsData(internalId),
        loadChatData(internalId),
        loadCommentaryData(internalId),
        loadAskData(internalId),
      ]);
    } catch (err) {
      setDetailError(
        err?.response?.data?.message ||
          err?.message ||
          'Unable to load delayed match details.'
      );
    } finally {
      setLoadingDetail(false);
    }
  }, [
    loadLeaderboardData,
    loadPredictionsData,
    loadChatData,
    loadCommentaryData,
    loadAskData,
  ]);

  useEffect(() => {
    loadFixtures();
  }, []);

  useEffect(() => {
    if (selectedId) {
      loadMatchDetail(selectedId);
    }
  }, [selectedId, loadMatchDetail]);

  const handleDelayedRealWsUpdate = useCallback((payload) => {
    if (payload?.match && String(payload.match.id) === String(selectedId)) {
      setSelectedDetail(payload.match);
      setDetailMeta({
        available: true,
        delayed: true,
        observedAt: payload.observedAt || null,
        publishedAt: payload.publishedAt || new Date().toISOString(),
        nextReleaseAt: null,
      });
      loadLeaderboardData(`real:${selectedId}`);
      if (isAuthenticated) {
        loadPredictionsData(`real:${selectedId}`);
      }
    }
  }, [selectedId, isAuthenticated, loadLeaderboardData, loadPredictionsData]);

  const handleWsChat = useCallback((msg) => {
    setChatMessages((prev) => mergeChatMessagesDeduplicated(prev, [msg]));
  }, []);

  const handleWsCommentary = useCallback((item) => {
    setCommentaries((prev) => mergeCommentariesDeduplicated(prev, [item]));
  }, []);

  const { connectionStatus } = useMatchWebSocket({
    matchId: realMatchId,
    enabled: Boolean(selectedId),
    onDelayedRealMatchUpdate: handleDelayedRealWsUpdate,
    onChat: handleWsChat,
    onCommentary: handleWsCommentary,
  });

  const handleSubmitWinnerPrediction = async ({ bucket }) => {
    if (!realMatchId) return;
    const data = await submitPrediction(realMatchId, { bucket });
    if (data?.prediction) {
      setPredictions((prev) => [...prev, data.prediction]);
    }
    loadLeaderboardData(realMatchId);
  };

  const handleSendChat = async ({ text, clientMessageId }) => {
    if (!realMatchId) return;
    const data = await sendChatMessage(realMatchId, { text, clientMessageId });
    if (data?.message) {
      setChatMessages((prev) => mergeChatMessagesDeduplicated(prev, [data.message]));
    }
  };

  const handleAskQuestion = async (question) => {
    const activeMeta = selectedDetail || selectedMeta;
    if (!realMatchId || !activeMeta) return;
    const matchContext = {
      title: `${activeMeta.homeTeam?.name} vs ${activeMeta.awayTeam?.name}`,
      teamA: activeMeta.homeTeam?.name,
      teamB: activeMeta.awayTeam?.name,
    };
    const data = await askMatch(realMatchId, question, matchContext);
    setAskHistory((prev) => [
      ...prev,
      { id: `user-${Date.now()}`, role: 'user', text: question },
      { id: `model-${Date.now() + 1}`, role: 'assistant', text: data.answer },
    ]);
  };

  const handleClearAsk = async () => {
    if (!realMatchId) return;
    await clearAskHistory(realMatchId);
    setAskHistory([]);
  };

  return (
    <section className="mx-auto max-w-6xl px-4 sm:px-6 py-8 sm:py-10 lg:py-6 lg:h-full lg:flex lg:flex-col lg:overflow-hidden space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 lg:shrink-0">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-800/60 bg-emerald-950/70 px-3 py-1 text-xs font-medium text-emerald-400">
            <Globe className="h-3.5 w-3.5" aria-hidden="true" />
            Real Cricket Data • Highlightly API
          </span>
          <h1 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight text-white">
            Real Cricket Fixtures &amp; Scores
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Actual match schedules and scores cached from Highlightly (separate from the simulated Demo Match).
          </p>
        </div>

        {selectedId && (
          <div className="inline-flex items-center gap-2 rounded-full border border-zinc-800 bg-[#111614] px-3 py-1 text-xs text-zinc-300">
            <Radio className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            <span>WS: {connectionStatus}</span>
          </div>
        )}
      </div>

      {/* Filters */}
      <div className="rounded-xl border border-zinc-800 bg-[#111614] p-4 flex flex-wrap items-end gap-3 lg:shrink-0">
        <div>
          <label htmlFor="real-match-date" className="block text-xs font-medium text-zinc-400 mb-1">
            Match Date
          </label>
          <div className="relative">
            <input
              id="real-match-date"
              type="date"
              value={date}
              onChange={(e) => {
                setCountryCode('');
                setDate(e.target.value);
              }}
              className="rounded-lg border border-zinc-800 bg-[#0b0f0d] px-3 py-2 text-sm text-white focus:border-emerald-700 focus:outline-none"
            />
          </div>
        </div>

        <Button
          variant="primary"
          size="sm"
          onClick={() => loadFixtures({ date, countryCode: '' })}
          disabled={loadingFixtures}
        >
          <Calendar className="h-4 w-4" aria-hidden="true" />
          Load by Date
        </Button>

        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            setCountryCode('IN');
            loadFixtures({ countryCode: 'IN' });
          }}
          disabled={loadingFixtures}
        >
          India Fixtures
        </Button>

        {fixturesMeta.lastUpdatedAt && (
          <span
            className={`ml-auto text-xs ${
              fixturesMeta.stale ? 'text-amber-300 font-medium' : 'text-zinc-400'
            }`}
          >
            {fixturesMeta.stale
              ? 'Stale Cache (Provider Temporarily Unavailable)'
              : fixturesMeta.cached
                ? 'Cached'
                : 'Fresh API'}{' '}
            • Updated {formatDateTime(fixturesMeta.lastUpdatedAt)}
          </span>
        )}
      </div>

      {loadingFixtures && (
        <div className="rounded-xl border border-zinc-800 bg-[#111614] p-8">
          <Loading label="Fetching real cricket fixtures..." />
        </div>
      )}

      {!loadingFixtures && fixturesError && (
        <ErrorState
          title="Could not load fixtures"
          message={fixturesError}
          onRetry={() => loadFixtures({ date, countryCode })}
        />
      )}

      {!loadingFixtures && !fixturesError && fixtures.length === 0 && (
        <div className="rounded-xl border border-zinc-800 bg-[#111614] p-8 text-center text-sm text-zinc-400">
          No fixtures found for the selected filter. Try another date or click India Fixtures.
        </div>
      )}

      {!loadingFixtures && !fixturesError && fixtures.length > 0 && (
        <div className="flex flex-col gap-6 lg:grid lg:grid-cols-12 lg:gap-6 lg:flex-1 lg:min-h-0 lg:overflow-hidden">
          {/* Fixtures List */}
          <div className="order-5 lg:order-none min-w-0 lg:col-span-5 space-y-3 lg:h-full lg:min-h-0 lg:overflow-y-auto lg:pr-2">
            {fixtures.map((fx) => {
              const active = String(fx.id) === String(selectedId);
              return (
                <button
                  key={fx.id}
                  type="button"
                  onClick={() => {
                    setSelectedDetail(null);
                    setSelectedMeta(fx);
                    setSelectedId(fx.id);
                  }}
                  className={`w-full text-left rounded-xl border p-4 transition-colors cursor-pointer ${
                    active
                      ? 'border-emerald-700 bg-emerald-950/25'
                      : 'border-zinc-800 bg-[#111614] hover:border-zinc-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                    <span className="truncate font-medium text-emerald-400">
                      {fx.league?.name || 'Cricket Match'}
                    </span>
                    <span className="shrink-0 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-zinc-300">
                      {fx.format || 'Match'}
                    </span>
                  </div>

                  <div className="mt-2.5 space-y-1.5 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-white truncate">
                        {fx.homeTeam?.name || 'Home Team'}
                      </span>
                      <span className="font-semibold tabular-nums text-zinc-200">
                        {fx.state?.home?.score ?? '—'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-white truncate">
                        {fx.awayTeam?.name || 'Away Team'}
                      </span>
                      <span className="font-semibold tabular-nums text-zinc-200">
                        {fx.state?.away?.score ?? '—'}
                      </span>
                    </div>
                  </div>

                  <p className="mt-2 text-xs text-zinc-400 truncate">
                    {fx.state?.report || fx.state?.description || formatDateTime(fx.startTime)}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Match Details & Scorecard */}
          <div className="contents lg:block lg:col-span-7 lg:h-full lg:min-h-0 lg:overflow-y-auto lg:pr-2">
            {loadingDetail && (
              <div className="order-1 lg:order-none min-w-0 rounded-xl border border-zinc-800 bg-[#111614] p-8">
                <Loading label="Loading match details..." />
              </div>
            )}

            {!loadingDetail && detailError && (
              <div className="order-1 lg:order-none min-w-0">
                <ErrorState
                  title="Unable to load match details"
                  message={detailError}
                  onRetry={() => loadMatchDetail(selectedId)}
                />
              </div>
            )}

            {!loadingDetail && !detailError && (selectedDetail || selectedMeta) && (() => {
              const headerMeta = selectedDetail || selectedMeta;
              const predictionMatch =
                selectedDetail ||
                (selectedMeta
                  ? {
                      ...selectedMeta,
                      state: {
                        description: selectedMeta.isScheduled
                          ? 'Scheduled'
                          : selectedMeta.lifecycleStatus || 'In Progress',
                      },
                    }
                  : null);

              return (
                <div className="contents lg:block">
                  <div className="order-1 lg:order-none min-w-0 rounded-xl border border-zinc-800 bg-[#111614] overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/90 bg-[#141a17] px-5 py-3.5">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                            Real API Data • Highlightly #{headerMeta.id}
                          </span>
                          <span className="rounded-full border border-amber-700/60 bg-amber-950/40 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                            5-Minute Delayed Feed
                          </span>
                        </div>
                        <h2 className="text-base sm:text-lg font-semibold text-white mt-0.5">
                          {headerMeta.homeTeam?.name} vs {headerMeta.awayTeam?.name}
                        </h2>
                        <p className="text-xs text-zinc-400">
                          {headerMeta.league?.name || 'Series'} • {headerMeta.format || 'Match'} •{' '}
                          {headerMeta.venue?.name || 'Venue TBA'}
                          {headerMeta.startTime ? ` • ${formatDateTime(headerMeta.startTime)}` : ''}
                        </p>
                      </div>

                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => loadMatchDetail(headerMeta.id)}
                        disabled={loadingDetail}
                      >
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        Refresh
                      </Button>
                    </div>

                    <div className="p-5 space-y-5">
                      {!selectedDetail ? (
                        <div className="rounded-lg border border-amber-800/40 bg-[#0d1210] p-4 space-y-2">
                          <p className="text-sm font-semibold text-amber-300">
                            Scoreboard: Waiting for first 5-minute delayed snapshot
                          </p>
                          <p className="text-xs text-zinc-400 leading-relaxed">
                            Match metadata is shown above. Unpublished live or final scores are held for 5 minutes from backend observation before release. Highlightly&apos;s update cadence and polling intervals can add further delay.
                          </p>
                          {detailMeta.nextReleaseAt && (
                            <p className="text-xs text-emerald-400">
                              Next scheduled snapshot release: {formatDateTime(detailMeta.nextReleaseAt)}
                            </p>
                          )}
                        </div>
                      ) : (
                        <>
                          {/* Delayed Snapshot Timestamp Banner */}
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-[#0d1210] px-3.5 py-2 text-xs text-zinc-400">
                            <span>
                              Status:{' '}
                              <strong className="text-zinc-200">
                                {selectedDetail.state?.description || 'Unknown'}
                              </strong>
                            </span>
                            <span>
                              Observed: {formatDateTime(detailMeta.observedAt)} • Published:{' '}
                              {formatDateTime(detailMeta.publishedAt)}
                            </span>
                          </div>

                          <p className="text-[11px] text-zinc-500">
                            5-minute delayed score snapshot feed (provider update cadence and polling intervals can add further delay; not ball-by-ball replay).
                          </p>

                          {/* Team Scores */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 transition-all duration-300">
                            <div className="rounded-lg border border-zinc-800/80 bg-[#0d1210] p-4">
                              <p className="text-xs text-zinc-400">{selectedDetail.homeTeam?.abbreviation || 'HOME'}</p>
                              <p className="mt-0.5 text-sm font-semibold text-white">
                                {selectedDetail.homeTeam?.name}
                              </p>
                              <p className="mt-2 text-2xl font-bold tabular-nums text-white">
                                {selectedDetail.state?.home?.score ?? '—'}
                              </p>
                              {selectedDetail.state?.home?.info && (
                                <p className="mt-0.5 text-xs text-zinc-400">
                                  {selectedDetail.state.home.info}
                                </p>
                              )}
                            </div>

                            <div className="rounded-lg border border-zinc-800/80 bg-[#0d1210] p-4">
                              <p className="text-xs text-zinc-400">{selectedDetail.awayTeam?.abbreviation || 'AWAY'}</p>
                              <p className="mt-0.5 text-sm font-semibold text-white">
                                {selectedDetail.awayTeam?.name}
                              </p>
                              <p className="mt-2 text-2xl font-bold tabular-nums text-white">
                                {selectedDetail.state?.away?.score ?? '—'}
                              </p>
                              {selectedDetail.state?.away?.info && (
                                <p className="mt-0.5 text-xs text-zinc-400">
                                  {selectedDetail.state.away.info}
                                </p>
                              )}
                            </div>
                          </div>

                          {selectedDetail.state?.report && (
                            <p className="text-sm font-medium text-emerald-400">
                              {selectedDetail.state.report}
                            </p>
                          )}

                          {/* Top Batsmen & Bowlers (when provided) */}
                          {(selectedDetail.bestBatsmen?.length > 0 ||
                            selectedDetail.bestBowlers?.length > 0) && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-zinc-800/80 pt-4">
                              <div>
                                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2">
                                  Top Batsmen (Series/Stats)
                                </h3>
                                <ul className="space-y-2">
                                  {selectedDetail.bestBatsmen.flatMap((teamGroup) =>
                                    (teamGroup.players || []).slice(0, 2).map((p) => (
                                      <li
                                        key={p.id}
                                        className="rounded-lg border border-zinc-800/70 bg-[#0d1210] px-3 py-2 text-xs flex justify-between gap-2"
                                      >
                                        <span className="text-zinc-200 font-medium truncate">
                                          {p.name}
                                        </span>
                                        <span className="text-zinc-400 tabular-nums shrink-0">
                                          {p.statistics?.runs ?? 0} runs (SR {p.statistics?.battingStrikeRate ?? '—'})
                                        </span>
                                      </li>
                                    ))
                                  )}
                                </ul>
                              </div>

                              <div>
                                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2">
                                  Top Bowlers (Series/Stats)
                                </h3>
                                <ul className="space-y-2">
                                  {selectedDetail.bestBowlers.flatMap((teamGroup) =>
                                    (teamGroup.players || []).slice(0, 2).map((p) => (
                                      <li
                                        key={p.id}
                                        className="rounded-lg border border-zinc-800/70 bg-[#0d1210] px-3 py-2 text-xs flex justify-between gap-2"
                                      >
                                        <span className="text-zinc-200 font-medium truncate">
                                          {p.name}
                                        </span>
                                        <span className="text-zinc-400 tabular-nums shrink-0">
                                          {p.statistics?.wickets ?? 0} wkts (Econ {p.statistics?.economy ?? '—'})
                                        </span>
                                      </li>
                                    ))
                                  )}
                                </ul>
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  <div className="contents lg:block lg:mt-6 lg:space-y-6">
                    {/* Winner Predictions & Match Leaderboard */}
                    <div className="order-4 lg:order-none min-w-0 grid grid-cols-1 xl:grid-cols-2 gap-6">
                      <PredictionsPanel
                        mode="winner"
                        realMatch={predictionMatch}
                        predictions={predictions}
                        loading={loadingPredictions}
                        error={predictionsError}
                        onSubmit={handleSubmitWinnerPrediction}
                        isAuthenticated={isAuthenticated}
                      />
                      <LeaderboardPanel
                        leaderboard={leaderboard}
                        loading={loadingLeaderboard}
                        error={leaderboardError}
                        onRefresh={() => loadLeaderboardData(realMatchId)}
                      />
                    </div>

                    {/* AI Insights */}
                    <div className="order-2 lg:order-none min-w-0">
                      <CommentaryPanel
                        commentaries={commentaries}
                        loading={loadingCommentary}
                        error={commentaryError}
                      />
                    </div>

                    {/* Ask the Match AI & Live Community Chat */}
                    <div className="order-3 lg:order-none min-w-0 grid grid-cols-1 xl:grid-cols-2 gap-6">
                      {isAuthenticated ? (
                        <AskMatchPanel
                          history={askHistory}
                          loadingHistory={loadingAskHistory}
                          onAsk={handleAskQuestion}
                          onClear={handleClearAsk}
                        />
                      ) : (
                        <div className="rounded-xl border border-zinc-800 bg-[#111614] p-5 space-y-3">
                          <div className="flex items-center gap-2 text-sm font-semibold text-white">
                            <Lock className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                            <span>Ask the Match AI</span>
                          </div>
                          <p className="text-xs text-zinc-400">
                            Log in to ask questions about {headerMeta.homeTeam?.name} vs{' '}
                            {headerMeta.awayTeam?.name}, player stats, and match strategy.
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <Button to="/login" variant="primary" size="sm">
                              Login
                            </Button>
                            <Button to="/signup" variant="secondary" size="sm">
                              Sign Up
                            </Button>
                          </div>
                        </div>
                      )}

                      {isAuthenticated ? (
                        <ChatPanel
                          messages={chatMessages}
                          loading={loadingChat}
                          error={chatError}
                          onSend={handleSendChat}
                        />
                      ) : (
                        <div className="rounded-xl border border-zinc-800 bg-[#111614] p-5 space-y-3">
                          <div className="flex items-center gap-2 text-sm font-semibold text-white">
                            <Lock className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                            <span>Live Community Chat ({chatMessages.length})</span>
                          </div>
                          <p className="text-xs text-zinc-400">
                            Log in to join the live fan discussion for this match.
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <Button to="/login" variant="primary" size="sm">
                              Login
                            </Button>
                            <Button to="/signup" variant="secondary" size="sm">
                              Sign Up
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </section>
  );
}
