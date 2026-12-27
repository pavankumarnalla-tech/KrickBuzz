import { useEffect, useRef, useState } from 'react';
import { AlertCircle, HelpCircle, Loader2, Sparkles, Trash2 } from 'lucide-react';
import Button from '../ui/Button';
import MarkdownText from '../common/MarkdownText';

export default function AskMatchPanel({
  history = [],
  loadingHistory = false,
  onAsk,
  onClear,
}) {
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState('');
  const threadRef = useRef(null);

  useEffect(() => {
    if (threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight;
    }
  }, [history.length]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (asking) return;
    setError('');

    const trimmed = question.trim();
    if (trimmed.length < 3) {
      setError('Please enter a question (at least 3 characters).');
      return;
    }

    setAsking(true);
    try {
      await onAsk(trimmed);
      setQuestion('');
    } catch (err) {
      setError(
        err?.response?.data?.message ||
          err?.message ||
          'Unable to get an answer right now.'
      );
    } finally {
      setAsking(false);
    }
  };

  const handleClear = async () => {
    if (clearing || asking || history.length === 0) return;
    setError('');
    setClearing(true);
    try {
      await onClear();
    } catch (err) {
      setError(
        err?.response?.data?.message ||
          err?.message ||
          'Unable to clear conversation history.'
      );
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="rounded-xl border border-zinc-800 bg-[#111614] overflow-hidden flex flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-zinc-800/90 px-5 py-3.5">
        <div className="flex items-center gap-2">
          <HelpCircle className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h2 className="text-sm sm:text-base font-semibold text-white">
            Ask the Match
          </h2>
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden sm:inline text-xs text-zinc-400">
            Grounded in live data
          </span>
          {history.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleClear}
              disabled={clearing || asking}
              aria-label="Clear Ask the Match conversation"
            >
              <Trash2 className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
              <span>{clearing ? 'Clearing...' : 'Clear Chat'}</span>
            </Button>
          )}
        </div>
      </div>

      {/* Conversation Thread */}
      <div
        ref={threadRef}
        className="p-4 space-y-2.5 max-h-60 min-h-[140px] overflow-y-auto bg-[#0d1210]/60"
      >
        {loadingHistory && history.length === 0 && (
          <p className="text-xs text-zinc-500 text-center py-6">
            Loading conversation history...
          </p>
        )}

        {!loadingHistory && history.length === 0 && (
          <p className="text-xs text-zinc-400 text-center py-6">
            Ask a question about the match score, overs, or recent deliveries. Follow-up questions are remembered.
          </p>
        )}

        {history.map((entry) => (
          <div
            key={entry.id}
            className={`rounded-lg border px-3.5 py-2.5 ${
              entry.role === 'user'
                ? 'border-zinc-800 bg-[#111614] ml-6'
                : 'border-emerald-900/60 bg-emerald-950/25 mr-6'
            }`}
          >
            <p
              className={`text-[11px] font-semibold uppercase tracking-wider mb-1 ${
                entry.role === 'user' ? 'text-zinc-400' : 'text-emerald-400'
              }`}
            >
              {entry.role === 'user' ? 'You' : 'Match Assistant'}
            </p>
            {entry.role === 'user' ? (
              <p className="text-sm text-zinc-100 leading-relaxed whitespace-pre-line">
                {entry.text}
              </p>
            ) : (
              <MarkdownText text={entry.text} />
            )}
          </div>
        ))}
      </div>

      <div className="border-t border-zinc-800/90 p-4 space-y-3 bg-[#111614]">
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-300"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2.5">
          <label htmlFor="ask-match-input" className="sr-only">
            Ask a question about this match
          </label>
          <input
            id="ask-match-input"
            type="text"
            maxLength={300}
            value={question}
            disabled={asking}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask a question or follow-up (e.g., What is the score?)"
            className="flex-1 rounded-lg border border-zinc-800 bg-[#0b0f0d] px-3.5 py-2 text-sm text-white placeholder-zinc-500 focus:border-emerald-700 focus:outline-none focus:ring-1 focus:ring-emerald-700 disabled:opacity-60"
          />
          <Button type="submit" variant="primary" size="sm" disabled={asking}>
            {asking ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Asking...
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                Ask AI
              </>
            )}
          </Button>
        </form>
      </div>
    </div>
  );
}
