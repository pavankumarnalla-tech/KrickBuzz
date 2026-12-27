import { WebSocket, WebSocketServer } from 'ws';
import { getBallsForMatchSince, getMatchById } from '../services/ball.service.js';

const matchSubscriptions = new Map();
let wssInstance = null;

function formatBallMessage(ball, currentActors = null) {
  return JSON.stringify({
    type: 'ball',
    seq: ball.seq,
    id: ball.id,
    matchId: ball.matchId,
    cycleNumber: ball.cycleNumber ?? 1,
    innings: ball.innings,
    over: ball.over,
    ballNumber: ball.ballNumber,
    runs: ball.runs,
    isWicket: ball.isWicket,
    isLegal: ball.isLegal,
    createdAt: ball.createdAt,
    ...(currentActors ? { currentActors } : {}),
  });
}

function sendBallToClient(client, ball, currentActors = null) {
  if (ball.seq <= client.lastSentSeq) {
    return;
  }
  if (client.ws.readyState !== WebSocket.OPEN) {
    return;
  }
  client.ws.send(formatBallMessage(ball, currentActors));
  client.lastSentSeq = ball.seq;
}

function removeClient(client) {
  const clients = matchSubscriptions.get(client.matchId);
  if (!clients) return;
  clients.delete(client);
  if (clients.size === 0) {
    matchSubscriptions.delete(client.matchId);
  }
}

/**
 * Broadcasts a newly persisted ball to all clients subscribed to ball.matchId.
 * Guarantees ascending seq and no duplicates per client.
 */
export function broadcastBall(ball, currentActors = null) {
  if (!ball?.matchId) return;
  const clients = matchSubscriptions.get(ball.matchId);
  if (!clients || clients.size === 0) return;

  for (const client of clients) {
    if (client.isReplaying) {
      client.buffer.push({ ball, currentActors });
    } else {
      sendBallToClient(client, ball, currentActors);
    }
  }
}

/**
 * Broadcasts a newly persisted chat message to all clients subscribed to chatMessage.matchId.
 */
export function broadcastChatMessage(chatMessage) {
  if (!chatMessage?.matchId) return;
  const clients = matchSubscriptions.get(chatMessage.matchId);
  if (!clients || clients.size === 0) return;

  const payload = JSON.stringify({
    type: 'chat',
    ...chatMessage,
  });

  for (const client of clients) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(payload);
    }
  }
}

/**
 * Broadcasts a newly persisted AI commentary item to all clients subscribed to commentary.matchId.
 */
export function broadcastCommentary(commentary) {
  if (!commentary?.matchId) return;
  const clients = matchSubscriptions.get(commentary.matchId);
  if (!clients || clients.size === 0) return;

  const payload = JSON.stringify({
    type: 'commentary',
    ...commentary,
  });

  for (const client of clients) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(payload);
    }
  }
}

export function initWebSocketServer(httpServer) {
  if (wssInstance) {
    return wssInstance;
  }

  const wss = new WebSocketServer({ noServer: true });
  wssInstance = wss;

  const handleUpgrade = (request, socket, head) => {
    try {
      const url = new URL(request.url || '/', 'http://localhost');
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request, url);
      });
    } catch {
      socket.destroy();
    }
  };

  httpServer.on('upgrade', handleUpgrade);

  wss.on('connection', async (ws, _request, url) => {
    const matchId = url.searchParams.get('matchId')?.trim() || '';
    const sinceParam = url.searchParams.get('since');
    const parsedSince = sinceParam !== null ? Number(sinceParam) : 0;
    const since = Number.isInteger(parsedSince) && parsedSince >= 0 ? parsedSince : 0;

    if (!matchId) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'error', message: 'Missing matchId query parameter.' }));
      }
      ws.close(1008, 'Invalid matchId');
      return;
    }

    let match = null;
    try {
      match = await getMatchById(matchId);
    } catch (err) {
      console.error('[WebSocket] Error validating matchId:', err.message);
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'error', message: 'Unable to verify match.' }));
      }
      ws.close(1011, 'Server error');
      return;
    }

    if (!match) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'error', message: `Match "${matchId}" does not exist.` }));
      }
      ws.close(1008, 'Unknown matchId');
      return;
    }

    if (ws.readyState !== WebSocket.OPEN) {
      return;
    }

    const client = {
      ws,
      matchId,
      lastSentSeq: since,
      isReplaying: true,
      buffer: [],
    };

    if (!matchSubscriptions.has(matchId)) {
      matchSubscriptions.set(matchId, new Set());
    }
    matchSubscriptions.get(matchId).add(client);

    ws.on('message', (raw) => {
      try {
        JSON.parse(raw.toString());
      } catch {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'error', message: 'Malformed JSON message.' }));
        }
      }
    });

    ws.on('close', () => removeClient(client));
    ws.on('error', () => removeClient(client));

    try {
      const replayBalls = await getBallsForMatchSince(matchId, since);
      for (const ball of replayBalls) {
        if (ws.readyState !== WebSocket.OPEN) break;
        sendBallToClient(client, ball);
      }

      client.buffer.sort((a, b) => a.ball.seq - b.ball.seq);
      for (const bufferedItem of client.buffer) {
        if (ws.readyState !== WebSocket.OPEN) break;
        sendBallToClient(client, bufferedItem.ball, bufferedItem.currentActors);
      }
      client.buffer = [];
      client.isReplaying = false;
    } catch (err) {
      console.error('[WebSocket] Replay error:', err.message);
      removeClient(client);
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(1011, 'Replay failed');
      }
    }
  });

  wss.on('close', () => {
    httpServer.off('upgrade', handleUpgrade);
    matchSubscriptions.clear();
    if (wssInstance === wss) {
      wssInstance = null;
    }
  });

  return wss;
}

export function closeWebSocketServer() {
  return new Promise((resolve) => {
    if (!wssInstance) {
      resolve();
      return;
    }
    const wss = wssInstance;
    for (const clients of matchSubscriptions.values()) {
      for (const client of clients) {
        try {
          client.ws.terminate();
        } catch {
          // ignore
        }
      }
    }
    matchSubscriptions.clear();
    wss.close(() => {
      wssInstance = null;
      resolve();
    });
  });
}

export function getSubscriberCount(matchId) {
  return matchSubscriptions.get(matchId)?.size ?? 0;
}
