import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldAlert,
} from 'lucide-react';
import Button from '../ui/Button';

function formatTimestamp(iso) {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function createClientMessageId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function ChatPanel({
  messages,
  loading,
  error,
  onSend,
}) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [deliveryState, setDeliveryState] = useState({ status: 'idle', message: '' });
  const pendingClientIdRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages.length]);

  const dispatchMessage = async (trimmed, clientMessageId) => {
    if (sending) return;

    setSending(true);
    setDeliveryState({
      status: 'sending',
      message: 'Checking moderation and sending...',
    });

    try {
      await onSend({ text: trimmed, clientMessageId });
      pendingClientIdRef.current = null;
      setText('');
      setDeliveryState({ status: 'sent', message: 'Message sent.' });
    } catch (err) {
      const status = err?.response?.status;
      const apiMessage = err?.response?.data?.message;

      if (status === 422) {
        pendingClientIdRef.current = null;
        setDeliveryState({
          status: 'rejected',
          message: apiMessage || 'Message rejected by moderation and was not saved.',
        });
      } else if (err?.code === 'ECONNABORTED') {
        setDeliveryState({
          status: 'failed',
          message:
            'Request timed out. You can safely retry without creating a duplicate.',
        });
      } else {
        setDeliveryState({
          status: 'failed',
          message: apiMessage || err?.message || 'Failed to send message.',
        });
      }
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (sending) return;

    const trimmed = text.trim();
    if (!trimmed) {
      setDeliveryState({
        status: 'failed',
        message: 'Please enter a message before sending.',
      });
      return;
    }

    if (!pendingClientIdRef.current) {
      pendingClientIdRef.current = createClientMessageId();
    }
    await dispatchMessage(trimmed, pendingClientIdRef.current);
  };

  const handleRetry = async () => {
    if (sending) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    if (!pendingClientIdRef.current) {
      pendingClientIdRef.current = createClientMessageId();
    }
    await dispatchMessage(trimmed, pendingClientIdRef.current);
  };

  return (
    <div className="rounded-xl border border-zinc-800 bg-[#111614] overflow-hidden flex flex-col">
      <div className="flex items-center justify-between border-b border-zinc-800/90 px-5 py-3.5">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h2 className="text-sm sm:text-base font-semibold text-white">
            Live Match Chat
          </h2>
        </div>
        <span className="text-xs text-zinc-400 tabular-nums">
          {messages.length} {messages.length === 1 ? 'message' : 'messages'}
        </span>
      </div>

      <div
        ref={listRef}
        className="p-4 space-y-3 h-72 overflow-y-auto bg-[#0d1210]/60"
      >
        {loading && messages.length === 0 && (
          <p className="text-xs text-zinc-500 text-center py-8">Loading chat history...</p>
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

        {!loading && !error && messages.length === 0 && (
          <p className="text-xs text-zinc-400 text-center py-10">
            No messages yet. Start the conversation!
          </p>
        )}

        {messages.map((msg) => (
          <div
            key={msg.id}
            className="rounded-lg border border-zinc-800/70 bg-[#111614] px-3.5 py-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-emerald-400 truncate">
                {msg.username}
              </span>
              <span className="text-[11px] text-zinc-500 tabular-nums shrink-0">
                {formatTimestamp(msg.createdAt)}
              </span>
            </div>
            <p className="mt-1 text-sm text-zinc-200 break-words">{msg.text}</p>
          </div>
        ))}
      </div>

      <form
        onSubmit={handleSubmit}
        className="border-t border-zinc-800/90 p-3.5 space-y-2 bg-[#111614]"
      >
        {deliveryState.status === 'sending' && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-md border border-zinc-800 bg-zinc-900/70 px-3 py-1.5 text-xs text-zinc-300"
          >
            <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" aria-hidden="true" />
            <span>{deliveryState.message}</span>
          </div>
        )}

        {deliveryState.status === 'sent' && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-md border border-emerald-900/60 bg-emerald-950/30 px-3 py-1.5 text-xs text-emerald-300"
          >
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            <span>{deliveryState.message}</span>
          </div>
        )}

        {deliveryState.status === 'rejected' && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-amber-800/60 bg-amber-950/30 px-3 py-2 text-xs text-amber-200"
          >
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-400" aria-hidden="true" />
            <span>{deliveryState.message}</span>
          </div>
        )}

        {deliveryState.status === 'failed' && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-md border border-red-900/60 bg-red-950/30 px-3 py-2 text-xs text-red-300"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-red-400" aria-hidden="true" />
              <span>{deliveryState.message}</span>
            </div>
            {text.trim() && (
              <Button type="button" variant="outline" size="sm" onClick={handleRetry} disabled={sending}>
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                Retry
              </Button>
            )}
          </div>
        )}

        <div className="flex items-center gap-2">
          <label htmlFor="match-chat-input" className="sr-only">
            Chat message
          </label>
          <input
            id="match-chat-input"
            type="text"
            maxLength={500}
            value={text}
            disabled={sending}
            onChange={(e) => {
              setText(e.target.value);
              pendingClientIdRef.current = null;
              if (deliveryState.status !== 'idle') {
                setDeliveryState({ status: 'idle', message: '' });
              }
            }}
            placeholder="Share your reaction to this delivery..."
            className="flex-1 rounded-lg border border-zinc-800 bg-[#0b0f0d] px-3.5 py-2 text-sm text-white placeholder-zinc-500 focus:border-emerald-700 focus:outline-none focus:ring-1 focus:ring-emerald-700 disabled:opacity-60"
          />
          <Button type="submit" variant="primary" size="sm" disabled={sending}>
            {sending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="h-4 w-4" aria-hidden="true" />
            )}
            <span className="sr-only sm:not-sr-only">
              {sending ? 'Sending...' : 'Send'}
            </span>
          </Button>
        </div>
      </form>
    </div>
  );
}
