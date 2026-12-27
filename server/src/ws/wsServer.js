import { WebSocket, WebSocketServer } from 'ws';
import { verifyAccessToken } from '../middleware/auth.middleware.js';
import { getBallsForMatchSince, getMatchById } from '../services/ball.service.js';
import {
  closeRedisClients,
  initRedisHub,
  publishMatchEvent,
} from '../services/redis.service.js';

const WS_SUBPROTOCOL = 'krikbuzz-ws';
const matchSubscriptions = new Map();
let wssInstance = null;

function extractWsToken(request) {
  const authHeader = request.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }

  const protocolHeader = request.headers['sec-websocket-protocol'];
  if (typeof protocolHeader === 'string' && protocolHeader.trim()) {
    const parts = protocolHeader
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    for (const part of parts) {
      if (part !== WS_SUBPROTOCOL) {
        return part;
      }
    }
  }

  return null;
}

function rejectUpgrade(socket, statusCode = 401, reason = 'Unauthorized') {
  try {
    socket.write(`HTTP/1.1 ${statusCode} ${reason}\r\nConnection: close\r\n\r\n`);
  } catch {
    // ignore write errors on closing socket
  }
  socket.destroy();
}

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

function deliverBallLocally(ball, currentActors = null) {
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

function deliverJsonToMatch(matchId, type, data) {
  if (!matchId) return;
  const clients = matchSubscriptions.get(matchId);
  if (!clients || clients.size === 0) return;

  const payload = JSON.stringify({
    type,
    ...data,
  });

  for (const client of clients) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(payload);
    }
  }
}

function handleRemoteMatchEvent(event) {
  if (!event?.type) return;
  if (event.type === 'ball') {
    deliverBallLocally(event.ball, event.currentActors ?? null);
  } else if (event.type === 'chat') {
    deliverJsonToMatch(event.data?.matchId, 'chat', event.data);
  } else if (event.type === 'commentary') {
    deliverJsonToMatch(event.data?.matchId, 'commentary', event.data);
  } else if (event.type === 'innings_summary') {
    deliverJsonToMatch(event.data?.matchId, 'innings_summary', event.data);
  }
}

/**
 * Broadcasts a newly persisted ball to all clients subscribed to ball.matchId
 * across local and Redis-connected backend instances.
 */
export function broadcastBall(ball, currentActors = null) {
  if (!ball?.matchId) return;
  deliverBallLocally(ball, currentActors);
  void publishMatchEvent(ball.matchId, {
    type: 'ball',
    ball,
    currentActors,
  });
}

/**
 * Broadcasts a newly persisted chat message to all clients subscribed to chatMessage.matchId
 * across local and Redis-connected backend instances.
 */
export function broadcastChatMessage(chatMessage) {
  if (!chatMessage?.matchId) return;
  deliverJsonToMatch(chatMessage.matchId, 'chat', chatMessage);
  void publishMatchEvent(chatMessage.matchId, {
    type: 'chat',
    data: chatMessage,
  });
}

/**
 * Broadcasts a newly persisted AI commentary item to all clients subscribed to commentary.matchId
 * across local and Redis-connected backend instances.
 */
export function broadcastCommentary(commentary) {
  if (!commentary?.matchId) return;
  deliverJsonToMatch(commentary.matchId, 'commentary', commentary);
  void publishMatchEvent(commentary.matchId, {
    type: 'commentary',
    data: commentary,
  });
}

/**
 * Broadcasts a newly persisted AI innings summary to all clients subscribed to summary.matchId
 * across local and Redis-connected backend instances.
 */
export function broadcastInningsSummary(summary) {
  if (!summary?.matchId) return;
  deliverJsonToMatch(summary.matchId, 'innings_summary', summary);
  void publishMatchEvent(summary.matchId, {
    type: 'innings_summary',
    data: summary,
  });
}

export function initWebSocketServer(httpServer) {
  if (wssInstance) {
    return wssInstance;
  }

  const wss = new WebSocketServer({
    noServer: true,
    handleProtocols(protocols) {
      return protocols.has(WS_SUBPROTOCOL) ? WS_SUBPROTOCOL : false;
    },
  });
  wssInstance = wss;

  void initRedisHub({ onMatchEvent: handleRemoteMatchEvent });

  const handleUpgrade = async (request, socket, head) => {
    try {
      const url = new URL(request.url || '/', 'http://localhost');
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }

      const token = extractWsToken(request);
      if (!token) {
        rejectUpgrade(socket, 401, 'Unauthorized');
        return;
      }

      let user;
      try {
        user = await verifyAccessToken(token);
      } catch (err) {
        const code = err?.statusCode === 500 ? 500 : 401;
        rejectUpgrade(socket, code, code === 500 ? 'Internal Server Error' : 'Unauthorized');
        return;
      }

      if (socket.destroyed) {
        return;
      }

      request.user = user;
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

export async function closeWebSocketServer() {
  await closeRedisClients();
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
