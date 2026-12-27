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
  initialSeq = 0,
  enabled = true,
  onBall,
  onChat,
  onCommentary,
  onRealMatchUpdate,
  onDelayedRealMatchUpdate,
  onReconnect,
}) {
  const [connectionStatus, setConnectionStatus] = useState(
    enabled ? 'RECONNECTING' : 'DISCONNECTED'
  );

  const lastSeqRef = useRef(initialSeq);
  const onBallRef = useRef(onBall);
  const onChatRef = useRef(onChat);
  const onCommentaryRef = useRef(onCommentary);
  const onRealMatchUpdateRef = useRef(onRealMatchUpdate);
  const onDelayedRealMatchUpdateRef = useRef(onDelayedRealMatchUpdate);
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
    onRealMatchUpdateRef.current = onRealMatchUpdate;
  }, [onRealMatchUpdate]);

  useEffect(() => {
    onDelayedRealMatchUpdateRef.current = onDelayedRealMatchUpdate;
  }, [onDelayedRealMatchUpdate]);

  useEffect(() => {
    onReconnectRef.current = onReconnect;
  }, [onReconnect]);

  useEffect(() => {
    if (initialSeq > lastSeqRef.current) {
      lastSeqRef.current = initialSeq;
    }
  }, [initialSeq]);

  useEffect(() => {
    if (!enabled || !matchId) {
      setConnectionStatus('DISCONNECTED');
      return undefined;
    }

    let isUnmounted = false;
    let socket = null;
    let reconnectTimer = null;

    const connect = () => {
      if (isUnmounted) return;

      const wsBase = resolveWsBaseUrl();
      const wsUrl = `${wsBase}/ws?matchId=${encodeURIComponent(matchId)}&since=${lastSeqRef.current}`;

      setConnectionStatus('RECONNECTING');
      socket = new WebSocket(wsUrl);

      socket.onopen = () => {
        if (isUnmounted) {
          socket.close();
          return;
        }
        const wasReconnect = retryCountRef.current > 0;
        retryCountRef.current = 0;
        setConnectionStatus('LIVE');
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
          } else if (data?.type === 'real_match_update' && data.match) {
            onRealMatchUpdateRef.current?.(data);
          } else if (data?.type === 'delayed_real_match_update' && data.match) {
            onDelayedRealMatchUpdateRef.current?.(data);
          }
        } catch {
          // Ignore malformed payloads safely
        }
      };

      socket.onerror = () => {
        // Error is followed by onclose which handles reconnection
      };

      socket.onclose = () => {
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
  }, [matchId, enabled]);

  return { connectionStatus };
}
