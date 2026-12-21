import { useEffect, useState, useCallback } from 'react';
import { Construction, CheckCircle2, ArrowLeft } from 'lucide-react';
import Button from '../components/ui/Button';
import Loading from '../components/common/Loading';
import ErrorState from '../components/common/ErrorState';
import { fetchHealthStatus } from '../services/healthService';

export default function MatchDemoPage() {
  const [health, setHealth] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const checkBackend = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await fetchHealthStatus();
      setHealth(data);
    } catch (err) {
      setError(err?.message || 'Could not reach the backend /api/health endpoint.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    checkBackend();
  }, [checkBackend]);

  return (
    <section className="mx-auto max-w-4xl px-4 sm:px-6 py-14 sm:py-20 space-y-8">
      <div>
        <Button to="/" variant="ghost" size="sm" className="mb-4 -ml-2">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Home
        </Button>

        <div className="rounded-xl border border-zinc-800 bg-[#111614] p-6 sm:p-8">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-800/60 bg-emerald-950/70 px-2.5 py-1 text-xs font-medium text-emerald-400">
            <Construction className="h-3.5 w-3.5" aria-hidden="true" />
            Development Placeholder
          </span>
          <h1 className="mt-4 text-2xl sm:text-3xl font-semibold tracking-tight text-white">
            Demo Match Centre
          </h1>
          <p className="mt-3 text-sm sm:text-base text-zinc-400 leading-relaxed">
            Live match functionality—including real-time WebSocket score updates, ball-by-ball
            commentary, match predictions, fan chat, and the Ask the Match AI assistant—will be
            implemented in subsequent development phases.
          </p>
        </div>
      </div>

      {/* Backend Connectivity Check */}
      <div className="rounded-xl border border-zinc-800 bg-[#111614] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/80 pb-4">
          <div>
            <h2 className="text-base font-semibold text-white">Backend API Connectivity</h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Verifies communication with <code className="text-zinc-300">GET /api/health</code>
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={checkBackend} disabled={loading}>
            Re-check Health
          </Button>
        </div>

        <div className="mt-4">
          {loading && <Loading label="Checking backend health..." />}
          {!loading && error && (
            <ErrorState
              title="Backend unreachable"
              message={error}
              onRetry={checkBackend}
            />
          )}
          {!loading && !error && health && (
            <div className="flex items-center gap-3 rounded-lg border border-emerald-900/60 bg-emerald-950/30 px-4 py-3 text-sm text-emerald-300">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" aria-hidden="true" />
              <span>
                Connected to Express API — Response:{' '}
                <code className="rounded bg-black/40 px-1.5 py-0.5 text-xs text-emerald-200">
                  {JSON.stringify(health)}
                </code>
              </span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
