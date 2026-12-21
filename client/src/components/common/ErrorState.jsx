import { AlertCircle } from 'lucide-react';
import Button from '../ui/Button';

export default function ErrorState({
  title = 'Unable to load data',
  message = 'Something went wrong while communicating with the server.',
  onRetry,
}) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-red-900/50 bg-red-950/20 p-5 text-left"
    >
      <div className="flex items-start gap-3">
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" aria-hidden="true" />
        <div className="flex-1">
          <h3 className="text-sm font-semibold text-red-200">{title}</h3>
          <p className="mt-1 text-sm text-red-300/80">{message}</p>
          {onRetry && (
            <div className="mt-3">
              <Button variant="outline" size="sm" onClick={onRetry}>
                Try Again
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
