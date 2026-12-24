import { RefreshCw, Trophy } from 'lucide-react';
import Button from '../ui/Button';

export default function LeaderboardPanel({
  leaderboard,
  loading,
  error,
  onRefresh,
}) {
  return (
    <div className="rounded-xl border border-zinc-800 bg-[#111614] overflow-hidden">
      <div className="flex items-center justify-between border-b border-zinc-800/90 px-5 py-3.5">
        <div className="flex items-center gap-2">
          <Trophy className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h2 className="text-sm sm:text-base font-semibold text-white">
            Match Leaderboard
          </h2>
        </div>
        <Button variant="ghost" size="sm" onClick={onRefresh} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </Button>
      </div>

      <div className="p-5">
        {error && (
          <p role="alert" className="text-xs text-red-400">
            {error}
          </p>
        )}

        {!error && loading && leaderboard.length === 0 && (
          <p className="text-xs text-zinc-500">Loading leaderboard...</p>
        )}

        {!error && !loading && leaderboard.length === 0 && (
          <p className="text-xs text-zinc-400">
            No predictions scored yet. Submit a prediction to join the leaderboard.
          </p>
        )}

        {leaderboard.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-800 text-zinc-500">
                  <th className="pb-2 font-medium">#</th>
                  <th className="pb-2 font-medium">Player</th>
                  <th className="pb-2 font-medium text-right">Picks</th>
                  <th className="pb-2 font-medium text-right">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60">
                {leaderboard.map((entry) => (
                  <tr key={entry.userId} className="text-zinc-200">
                    <td className="py-2.5 font-semibold tabular-nums text-emerald-400">
                      {entry.rank}
                    </td>
                    <td className="py-2.5 font-medium">{entry.name}</td>
                    <td className="py-2.5 text-right tabular-nums text-zinc-400">
                      {entry.predictionsCount}
                    </td>
                    <td className="py-2.5 text-right font-semibold tabular-nums text-white">
                      {entry.totalPoints}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
