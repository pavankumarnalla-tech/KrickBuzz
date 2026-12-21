import { Loader2 } from 'lucide-react';

export default function Loading({ label = 'Loading...' }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-center gap-2.5 py-8 text-sm text-zinc-400"
    >
      <Loader2 className="h-4 w-4 animate-spin text-emerald-500" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}
