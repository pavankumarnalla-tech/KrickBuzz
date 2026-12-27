import { Sparkles } from 'lucide-react';

export default function InningsSummaryCard({ summaries = [] }) {
  if (!Array.isArray(summaries) || summaries.length === 0) {
    return null;
  }

  return (
    <div className="rounded-xl border border-emerald-900/60 bg-[#111614] overflow-hidden">
      <div className="flex items-center justify-between border-b border-zinc-800/90 bg-[#141a17] px-5 py-3.5">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h2 className="text-sm sm:text-base font-semibold text-white">
            AI Innings Summary
          </h2>
        </div>
        <span className="text-xs text-zinc-400">3 Key Highlights</span>
      </div>

      <div className="divide-y divide-zinc-800/80">
        {summaries.map((item) => {
          const highlights = Array.isArray(item.highlights) ? item.highlights.slice(0, 3) : [];
          return (
            <div key={item.id || `${item.cycleNumber}-${item.innings}`} className="p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="rounded-md border border-emerald-800/60 bg-emerald-950/60 px-2.5 py-0.5 text-xs font-semibold text-emerald-300">
                  Innings {item.innings} Complete
                </span>
                {item.provider && (
                  <span className="text-[11px] uppercase tracking-wider text-zinc-400">
                    AI • {item.provider}
                  </span>
                )}
              </div>

              <p className="text-sm text-zinc-200 leading-relaxed">{item.summary}</p>

              {highlights.length > 0 && (
                <ul className="space-y-1.5 pt-1">
                  {highlights.map((highlight, idx) => (
                    <li
                      key={`${item.id || item.innings}-hl-${idx}`}
                      className="flex items-start gap-2.5 text-xs sm:text-sm text-zinc-300"
                    >
                      <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-emerald-800/70 bg-emerald-950/60 text-[11px] font-bold text-emerald-300 tabular-nums">
                        {idx + 1}
                      </span>
                      <span className="leading-relaxed">{highlight}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
