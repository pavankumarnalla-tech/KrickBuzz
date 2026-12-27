import { useEffect, useRef, useState } from 'react';

function resolveWsBaseUrl() {
  if (import.meta.env.VITE_WS_URL) {
    return import.meta.env.VITE_WS_URL.replace(/\/$/, '');
  }
  const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';
  const origin = apiUrl.replace(/\/api\/?$/, '');
  return origin.replace(/^http/, 'ws');
}

export function useMatchWebSocket({
  matchId,
  token,
  initialSeq = 0,
  enabled = true,
  onBall,
  onChat,
  onCommentary,
  onInningsSummary,
  onReconnect,
}) {
  const [connectionStatus, setConnectionStatus] = useState(
    enabled ? 'RECONNECTING' : 'DISCONNECTED'
  );
  const [wsDiagnostics, setWsDiagnostics] = useState({
    wsUrl: '',
    lastEvent: 'init',
    lastCloseCode: null,
    lastCloseReason: '',
    lastError: '',
    attemptCount: 0,
  });

  const lastSeqRef = useRef(initialSeq);
  const onBallRef = useRef(onBall);
  const onChatRef = useRef(onChat);
  const onCommentaryRef = useRef(onCommentary);
  const onInningsSummaryRef = useRef(onInningsSummary);
  const onReconnectRef = useRef(onReconnect);
  const retryCountRef = useRef(0);

  useEffect(() => {
    onBallRef.current = onBall;
  }, [onBall]);

  useEffect(() => {
    onChatRef.current = onChat;
  }, [onChat]);

  useEffect(() => {
    onCommentaryRef.current = onCommentary;
  }, [onCommentary]);

  useEffect(() => {
    onInningsSummaryRef.current = onInningsSummary;
  }, [onInningsSummary]);

  useEffect(() => {
    onReconnectRef.current = onReconnect;
  }, [onReconnect]);

  useEffect(() => {
    if (initialSeq > lastSeqRef.current) {
      lastSeqRef.current = initialSeq;
    }
  }, [initialSeq]);

  useEffect(() => {
    if (!enabled || !matchId || !token) {
      const reason = !enabled ? 'disabled' : !matchId ? 'missing_matchId' : 'missing_token';
      console.info('[WS] skipped', {
        matchId: matchId || null,
        enabled: Boolean(enabled),
        hasToken: Boolean(token),
        reason,
      });
      setConnectionStatus('DISCONNECTED');
      setWsDiagnostics((prev) => ({
        ...prev,
        lastEvent: 'skipped',
        lastError: reason,
      }));
      return undefined;
    }

    let isUnmounted = false;
    let socket = null;
    let reconnectTimer = null;

    const connect = () => {
      if (isUnmounted) return;

      const wsBase = resolveWsBaseUrl();
      const wsUrl = `${wsBase}/ws?matchId=${encodeURIComponent(matchId)}&since=${lastSeqRef.current}`;

      console.info('[WS] connecting', {
        wsUrl,
        matchId,
        hasToken: Boolean(token),
        attempt: retryCountRef.current + 1,
      });
      setConnectionStatus('RECONNECTING');
      setWsDiagnostics((prev) => ({
        ...prev,
        wsUrl,
        lastEvent: 'connecting',
        lastError: '',
        attemptCount: prev.attemptCount + 1,
      }));

      try {
        socket = new WebSocket(wsUrl, ['krikbuzz-ws', token]);
      } catch (err) {
        const message = err?.message || 'WebSocket constructor failed';
        console.error('[WS] constructor error', { wsUrl, message });
        setConnectionStatus('DISCONNECTED');
        setWsDiagnostics((prev) => ({
          ...prev,
          wsUrl,
          lastEvent: 'constructor_error',
          lastError: message,
        }));
        return;
      }

      socket.onopen = () => {
        if (isUnmounted) {
          socket.close();
          return;
        }
        const wasReconnect = retryCountRef.current > 0;
        retryCountRef.current = 0;
        console.info('[WS] open', { wsUrl, protocol: socket.protocol || '' });
        setConnectionStatus('LIVE');
        setWsDiagnostics((prev) => ({
          ...prev,
          wsUrl,
          lastEvent: 'open',
          lastCloseCode: null,
          lastCloseReason: '',
          lastError: '',
        }));
        if (wasReconnect) {
          onReconnectRef.current?.();
        }
      };

      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data?.type === 'ball' && typeof data.seq === 'number') {
            if (data.seq <= lastSeqRef.current) {
              return;
            }
            lastSeqRef.current = data.seq;
            onBallRef.current?.(data);
          } else if (data?.type === 'chat' && data.id) {
            onChatRef.current?.(data);
          } else if (data?.type === 'commentary' && data.id) {
            onCommentaryRef.current?.(data);
          } else if (data?.type === 'innings_summary' && data.id) {
            onInningsSummaryRef.current?.(data);
          }
        } catch {
          // Ignore malformed payloads safely
        }
      };

      socket.onerror = () => {
        console.error('[WS] error', { wsUrl, readyState: socket?.readyState });
        setWsDiagnostics((prev) => ({
          ...prev,
          wsUrl,
          lastEvent: 'error',
          lastError: 'WebSocket error event',
        }));
        // Error is followed by onclose which handles reconnection
      };

      socket.onclose = (event) => {
        console.warn('[WS] close', {
          wsUrl,
          code: event?.code ?? null,
          reason: event?.reason || '',
          wasClean: Boolean(event?.wasClean),
        });
        setWsDiagnostics((prev) => ({
          ...prev,
          wsUrl,
          lastEvent: 'close',
          lastCloseCode: event?.code ?? null,
          lastCloseReason: event?.reason || '',
        }));
        if (isUnmounted) {
          setConnectionStatus('DISCONNECTED');
          return;
        }

        setConnectionStatus('RECONNECTING');
        const delayMs = Math.min(1000 * 2 ** retryCountRef.current, 5000);
        retryCountRef.current += 1;
        reconnectTimer = setTimeout(connect, delayMs);
      };
    };

    connect();

    return () => {
      isUnmounted = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
      }
      if (
        socket &&
        (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
      ) {
        socket.close();
      }
      setConnectionStatus('DISCONNECTED');
    };
  }, [matchId, enabled, token]);

  return { connectionStatus, wsDiagnostics };
}
