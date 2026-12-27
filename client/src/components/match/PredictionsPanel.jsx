import { useState } from 'react';
import { AlertCircle, CheckCircle2, Lock, TrendingUp } from 'lucide-react';
import Button from '../ui/Button';

const BUCKETS = [
  { value: '0-5', label: '0–5 runs' },
  { value: '6-10', label: '6–10 runs' },
  { value: '11+', label: '11+ runs' },
];

export default function PredictionsPanel({
  mode = 'over',
  realMatch = null,
  scoreboard,
  balls = [],
  predictions = [],
  loading,
  error,
  onSubmit,
  isAuthenticated = true,
}) {
  const [selectedBucket, setSelectedBucket] = useState('6-10');
  const [selectedWinner, setSelectedWinner] = useState('HOME');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState({ type: '', message: '' });

  const isWinnerMode = mode === 'winner';

  const activeCycle = scoreboard?.cycleNumber ?? 1;
  const currentOver = Math.floor((scoreboard?.legalBalls ?? 0) / 6);
  const currentOverStarted = balls.some(
    (b) =>
      (b.cycleNumber ?? 1) === activeCycle &&
      b.innings === scoreboard?.innings &&
      b.over === currentOver
  );
  const targetOver = currentOverStarted ? currentOver + 1 : currentOver;
  const maxOvers = scoreboard?.config?.maxOvers ?? 20;
  const isOverLocked = scoreboard?.status === 'COMPLETED' || targetOver >= maxOvers;

  const existingForTarget = isWinnerMode
    ? predictions.find((p) => p.innings === 0 && p.over === 0)
    : predictions.find(
        (p) =>
          (p.cycleNumber ?? 1) === activeCycle &&
          p.innings === scoreboard?.innings &&
          p.over === targetOver
      );

  const realDesc = String(realMatch?.state?.description || '').trim();
  const isRealScheduled =
    Boolean(realMatch) &&
    !realMatch?.state?.home?.score &&
    !realMatch?.state?.away?.score &&
    realMatch?.state?.winningTeamId == null &&
    /scheduled|not started|upcoming/i.test(realDesc) &&
    !/live|in progress|innings|finished|complete|won|result|abandon|cancel|no result|tie|draw|stumps|lunch|tea|break|delay/i.test(
      realDesc
    );

  const isLocked = isWinnerMode ? !isRealScheduled : isOverLocked;

  const winnerOptions = [
    { value: 'HOME', label: realMatch?.homeTeam?.shortName || realMatch?.homeTeam?.name || 'Home Team' },
    { value: 'AWAY', label: realMatch?.awayTeam?.shortName || realMatch?.awayTeam?.name || 'Away Team' },
    { value: 'DRAW_TIE', label: 'Draw / Tie' },
  ];

  const formatBucketLabel = (bucket) => {
    if (!isWinnerMode) return `${bucket} runs`;
    if (bucket === 'HOME') return realMatch?.homeTeam?.name || 'Home Team';
    if (bucket === 'AWAY') return realMatch?.awayTeam?.name || 'Away Team';
    if (bucket === 'DRAW_TIE') return 'Draw / Tie';
    return bucket;
  };

  const handlePredict = async () => {
    setFeedback({ type: '', message: '' });
    setSubmitting(true);
    try {
      if (isWinnerMode) {
        await onSubmit({ bucket: selectedWinner });
        setFeedback({
          type: 'success',
          message: `Winner prediction locked: ${formatBucketLabel(selectedWinner)}.`,
        });
      } else {
        await onSubmit({
          innings: scoreboard.innings,
          over: targetOver,
          bucket: selectedBucket,
        });
        setFeedback({
          type: 'success',
          message: `Prediction locked for Innings ${scoreboard.innings}, Over ${targetOver + 1}: ${selectedBucket} runs.`,
        });
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        message:
          err?.response?.data?.message ||
          err?.message ||
          'Failed to submit prediction.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-xl border border-zinc-800 bg-[#111614] overflow-hidden">
      <div className="flex items-center justify-between border-b border-zinc-800/90 px-5 py-3.5">
        <div className="flex items-center gap-2">
          <TrendingUp className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h2 className="text-sm sm:text-base font-semibold text-white">
            {isWinnerMode ? 'Match Winner Prediction' : 'Over Predictions'}
          </h2>
        </div>
        <span className="text-xs text-zinc-400">
          {isWinnerMode ? '10 pts exact winner' : '10 pts exact • 3 pts adjacent'}
        </span>
      </div>

      <div className="p-5 space-y-4">
        {!isAuthenticated ? (
          <div className="rounded-lg border border-zinc-800 bg-[#0d1210] p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-medium text-zinc-200">
              <Lock className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              <span>
                {isWinnerMode
                  ? 'Sign in to submit match winner predictions'
                  : 'Sign in to submit over predictions'}
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              {isWinnerMode
                ? 'Log in or create an account to pick the match winner before play begins and earn points on the leaderboard.'
                : 'Log in or create an account to lock your run-range prediction before each over starts and earn points on the leaderboard.'}
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              <Button to="/login" variant="primary" size="sm">
                Login
              </Button>
              <Button to="/signup" variant="secondary" size="sm">
                Sign Up
              </Button>
            </div>
          </div>
        ) : existingForTarget ? (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-900/60 bg-emerald-950/30 px-4 py-3 text-sm">
            <div className="flex items-center gap-2.5 text-emerald-300">
              <Lock className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              <span>
                {isWinnerMode
                  ? 'Match winner prediction locked'
                  : `Innings ${scoreboard.innings} • Over ${targetOver + 1} locked`}
              </span>
            </div>
            <span className="rounded-md border border-emerald-700/60 bg-emerald-900/60 px-2.5 py-0.5 text-xs font-semibold text-emerald-200">
              {formatBucketLabel(existingForTarget.bucket)}
            </span>
          </div>
        ) : isLocked ? (
          <div className="flex items-center gap-2.5 rounded-lg border border-zinc-800 bg-[#0d1210] px-4 py-3 text-sm text-zinc-400">
            <Lock className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden="true" />
            <span>
              {isWinnerMode
                ? 'Winner predictions are locked because this match has already started or finished.'
                : 'Predictions are closed for this innings.'}
            </span>
          </div>
        ) : isWinnerMode ? (
          <div className="space-y-3">
            <p className="text-xs text-zinc-400">
              Predict the match winner for{' '}
              <strong className="text-zinc-200">
                {realMatch?.homeTeam?.name} vs {realMatch?.awayTeam?.name}
              </strong>
              :
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {winnerOptions.map((opt) => {
                const active = selectedWinner === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setSelectedWinner(opt.value)}
                    className={`rounded-lg border px-3 py-2 text-xs sm:text-sm font-medium transition-colors cursor-pointer truncate ${
                      active
                        ? 'border-emerald-600 bg-emerald-900/60 text-white'
                        : 'border-zinc-800 bg-[#0d1210] text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <Button
              variant="primary"
              size="sm"
              className="w-full"
              disabled={submitting}
              onClick={handlePredict}
            >
              {submitting
                ? 'Submitting...'
                : `Lock Winner Pick (${formatBucketLabel(selectedWinner)})`}
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-zinc-400">
              Predict total runs (including extras) for{' '}
              <strong className="text-zinc-200">
                Innings {scoreboard?.innings}, Over {targetOver + 1}
              </strong>
              :
            </p>
            <div className="grid grid-cols-3 gap-2">
              {BUCKETS.map((b) => {
                const active = selectedBucket === b.value;
                return (
                  <button
                    key={b.value}
                    type="button"
                    onClick={() => setSelectedBucket(b.value)}
                    className={`rounded-lg border px-3 py-2 text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                      active
                        ? 'border-emerald-600 bg-emerald-900/60 text-white'
                        : 'border-zinc-800 bg-[#0d1210] text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    {b.label}
                  </button>
                );
              })}
            </div>
            <Button
              variant="primary"
              size="sm"
              className="w-full"
              disabled={submitting}
              onClick={handlePredict}
            >
              {submitting
                ? 'Submitting...'
                : `Lock Prediction (${selectedBucket})`}
            </Button>
          </div>
        )}

        {feedback.message && (
          <div
            role={feedback.type === 'error' ? 'alert' : 'status'}
            className={`flex items-start gap-2 rounded-lg border p-3 text-xs ${
              feedback.type === 'error'
                ? 'border-red-900/60 bg-red-950/30 text-red-300'
                : 'border-emerald-900/60 bg-emerald-950/30 text-emerald-300'
            }`}
          >
            {feedback.type === 'error' ? (
              <AlertCircle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            )}
            <span>{feedback.message}</span>
          </div>
        )}

        {error && (
          <p className="text-xs text-red-400">{error}</p>
        )}

        <div className="border-t border-zinc-800/80 pt-3">
          <p className="text-xs font-medium text-zinc-400 mb-2">
            Your Predictions ({predictions.length})
          </p>
          {loading ? (
            <p className="text-xs text-zinc-500">Loading your predictions...</p>
          ) : predictions.length === 0 ? (
            <p className="text-xs text-zinc-500">
              No predictions submitted for this match yet.
            </p>
          ) : (
            <ul className="space-y-1.5 max-h-44 overflow-y-auto">
              {[...predictions]
                .sort((a, b) => b.innings - a.innings || b.over - a.over)
                .map((p) => (
                  <li
                    key={p.id}
                    className="flex items-center justify-between rounded-md border border-zinc-800/70 bg-[#0d1210] px-3 py-2 text-xs"
                  >
                    <span className="text-zinc-300 tabular-nums">
                      {isWinnerMode
                        ? `Match Winner: ${formatBucketLabel(p.bucket)}`
                        : `Inn ${p.innings} • Over ${p.over + 1} (${p.bucket})`}
                    </span>
                    <span
                      className={`font-semibold tabular-nums ${
                        p.isScored
                          ? p.points > 0
                            ? 'text-emerald-400'
                            : 'text-zinc-500'
                          : 'text-amber-300'
                      }`}
                    >
                      {p.isScored
                        ? p.points === 10
                          ? isWinnerMode
                            ? '10 pts • Winner'
                            : '10 pts • Exact'
                          : p.points === 3
                            ? '3 pts • Adjacent'
                            : '0 pts • Missed'
                        : 'Pending'}
                    </span>
                  </li>
                ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
