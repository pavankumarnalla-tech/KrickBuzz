import { ArrowRight, Radio } from 'lucide-react';
import Button from '../ui/Button';
import { DEMO_MATCH_PREVIEW } from '../../utils/demoMatchData';

export default function MatchPreview({ match = DEMO_MATCH_PREVIEW }) {
  return (
    <div className="rounded-xl border border-zinc-800 bg-[#111614] overflow-hidden shadow-lg shadow-black/20">
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/90 bg-[#141a17] px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-700/50 bg-emerald-950/80 px-2.5 py-0.5 text-xs font-semibold tracking-wide text-emerald-400">
            <Radio className="h-3 w-3" aria-hidden="true" />
            DEMO PREVIEW
          </span>
          <span className="text-xs font-medium text-zinc-400">{match.series}</span>
        </div>
        <span className="text-xs text-zinc-500">{match.venue}</span>
      </div>

      {/* Scoreboard body */}
      <div className="p-5 sm:p-6">
        <div className="space-y-4">
          {match.teams.map((team) => (
            <div
              key={team.code}
              className="flex items-center justify-between gap-4 rounded-lg border border-zinc-800/60 bg-[#0d1210] px-4 py-3.5"
            >
              <div className="flex items-center gap-3">
                <span className="inline-flex h-9 w-11 items-center justify-center rounded-md border border-zinc-800 bg-zinc-900 text-xs font-bold tracking-wider text-zinc-200">
                  {team.code}
                </span>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-white">{team.name}</span>
                    {team.isBatting && (
                      <span
                        className="h-2 w-2 rounded-full bg-emerald-500"
                        title="Currently batting"
                        aria-label="Currently batting"
                      />
                    )}
                  </div>
                  <p className="text-xs text-zinc-500">
                    {team.isBatting ? 'Batting' : '1st Innings'}
                  </p>
                </div>
              </div>

              <div className="text-right">
                <p className="text-lg sm:text-xl font-semibold tabular-nums text-white">
                  {team.score}
                </p>
                <p className="text-xs tabular-nums text-zinc-400">{team.overs}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Status footer */}
        <div className="mt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-t border-zinc-800/80 pt-4">
          <div>
            <p className="text-sm font-medium text-emerald-400">{match.summary}</p>
            <p className="mt-0.5 text-xs text-zinc-500">
              {match.runRate} • {match.statusNote}
            </p>
          </div>
          <Button to={`/match/${match.matchId}`} variant="secondary" size="sm">
            Open Match Centre
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  );
}
