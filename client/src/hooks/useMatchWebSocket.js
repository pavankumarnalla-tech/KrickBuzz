import { useEffect, useRef, useState } from 'react';

function resolveWsBaseUrl() {
  if (import.meta.env.VITE_WS_URL) {
    return import.meta.env.VITE_WS_URL.replace(/\/$/, '');
  }
  const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';
  const origin = apiUrl.replace(/\/api\/?$/, '');
  return origin.replace(/^http/, 'ws');
}

export function useMatchWebSocket({ matchId, initialSeq = 0, enabled = true, onBall }) {
  const [connectionStatus, setConnectionStatus] = useState(
    enabled ? 'RECONNECTING' : 'DISCONNECTED'
  );

  const lastSeqRef = useRef(initialSeq);
  const onBallRef = useRef(onBall);
  const retryCountRef = useRef(0);

  useEffect(() => {
    onBallRef.current = onBall;
  }, [onBall]);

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

      setConnectionStatus(retryCountRef.current > 0 ? 'RECONNECTING' : 'RECONNECTING');
      socket = new WebSocket(wsUrl);

      socket.onopen = () => {
        if (isUnmounted) {
          socket.close();
          return;
        }
        retryCountRef.current = 0;
        setConnectionStatus('LIVE');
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
      if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
        socket.close();
      }
      setConnectionStatus('DISCONNECTED');
    };
  }, [matchId, enabled]);

  return { connectionStatus };
}
