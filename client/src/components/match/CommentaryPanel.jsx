import { Sparkles, AlertCircle } from 'lucide-react';

export default function CommentaryPanel({ commentaries, loading, error }) {
  const ordered = [...commentaries].reverse();

  return (
    <div className="rounded-xl border border-zinc-800 bg-[#111614] overflow-hidden">
      <div className="flex items-center justify-between border-b border-zinc-800/90 px-5 py-3.5">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h2 className="text-sm sm:text-base font-semibold text-white">
            AI Broadcast Commentary
          </h2>
        </div>
        <span className="text-xs text-zinc-400 tabular-nums">
          {commentaries.length} {commentaries.length === 1 ? 'note' : 'notes'}
        </span>
      </div>

      <div className="p-4 space-y-2.5 max-h-72 overflow-y-auto bg-[#0d1210]/60">
        {loading && commentaries.length === 0 && (
          <p className="text-xs text-zinc-500 text-center py-6">
            Loading AI commentary...
          </p>
        )}

        {!loading && error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-300"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {!loading && !error && ordered.length === 0 && (
          <p className="text-xs text-zinc-400 text-center py-6">
            AI commentary will appear here as deliveries are bowled.
          </p>
        )}

        {ordered.map((item) => (
          <div
            key={item.id}
            className="rounded-lg border border-zinc-800/70 bg-[#111614] px-3.5 py-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                {item.overRef}
              </span>
              {item.isAi && (
                <span className="rounded border border-emerald-800/60 bg-emerald-950/60 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                  AI
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-zinc-200 leading-relaxed">{item.text}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
