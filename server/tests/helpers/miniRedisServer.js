import net from 'node:net';

function encodeBulkString(str) {
  if (str === null || str === undefined) return '$-1\r\n';
  const buf = Buffer.from(String(str), 'utf8');
  return `$${buf.length}\r\n${buf.toString('utf8')}\r\n`;
}

function encodeArray(items) {
  return `*${items.length}\r\n${items.map((item) => (typeof item === 'number' ? `:${item}\r\n` : encodeBulkString(item))).join('')}`;
}

function parseRespCommands(buffer) {
  const commands = [];
  let offset = 0;

  while (offset < buffer.length) {
    if (buffer[offset] !== 42) {
      // Inline command fallback
      const nl = buffer.indexOf('\r\n', offset);
      if (nl === -1) break;
      const line = buffer.toString('utf8', offset, nl).trim();
      if (line) commands.push(line.split(/\s+/));
      offset = nl + 2;
      continue;
    }

    const firstCrLf = buffer.indexOf('\r\n', offset);
    if (firstCrLf === -1) break;
    const count = Number(buffer.toString('utf8', offset + 1, firstCrLf));
    let pos = firstCrLf + 2;
    const args = [];
    let incomplete = false;

    for (let i = 0; i < count; i++) {
      if (pos >= buffer.length || buffer[pos] !== 36) {
        incomplete = true;
        break;
      }
      const lenCrLf = buffer.indexOf('\r\n', pos);
      if (lenCrLf === -1) {
        incomplete = true;
        break;
      }
      const byteLen = Number(buffer.toString('utf8', pos + 1, lenCrLf));
      const dataStart = lenCrLf + 2;
      const dataEnd = dataStart + byteLen;
      if (dataEnd + 2 > buffer.length) {
        incomplete = true;
        break;
      }
      args.push(buffer.toString('utf8', dataStart, dataEnd));
      pos = dataEnd + 2;
    }

    if (incomplete) break;
    commands.push(args);
    offset = pos;
  }

  return { commands, remaining: buffer.subarray(offset) };
}

/**
 * Lightweight RESP2 TCP server for multi-instance ioredis integration tests.
 */
export function createMiniRedisServer() {
  const store = new Map(); // key -> { value, expiresAt: number | null }
  const channels = new Map(); // channel -> Set<net.Socket>
  const sockets = new Set();

  function getEntry(key) {
    const entry = store.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && Date.now() >= entry.expiresAt) {
      store.delete(key);
      return null;
    }
    return entry;
  }

  const server = net.createServer((socket) => {
    sockets.add(socket);
    let buf = Buffer.alloc(0);

    socket.on('close', () => {
      sockets.delete(socket);
      for (const subs of channels.values()) {
        subs.delete(socket);
      }
    });
    socket.on('error', () => {});

    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const { commands, remaining } = parseRespCommands(buf);
      buf = remaining;

      for (const args of commands) {
        const cmd = String(args[0] || '').toUpperCase();

        if (cmd === 'PING') {
          socket.write(args[1] ? encodeBulkString(args[1]) : '+PONG\r\n');
        } else if (cmd === 'CLIENT' || cmd === 'AUTH' || cmd === 'SELECT') {
          socket.write('+OK\r\n');
        } else if (cmd === 'COMMAND') {
          socket.write('*0\r\n');
        } else if (cmd === 'HELLO') {
          socket.write("-ERR unknown command 'hello'\r\n");
        } else if (cmd === 'INFO') {
          socket.write(encodeBulkString('# Server\r\nredis_version:7.0.0\r\n'));
        } else if (cmd === 'QUIT') {
          socket.write('+OK\r\n');
          socket.end();
        } else if (cmd === 'SUBSCRIBE') {
          for (let i = 1; i < args.length; i++) {
            const ch = args[i];
            if (!channels.has(ch)) channels.set(ch, new Set());
            channels.get(ch).add(socket);
            socket.write(encodeArray(['subscribe', ch, i]));
          }
        } else if (cmd === 'UNSUBSCRIBE') {
          const chList = args.slice(1);
          for (let i = 0; i < chList.length; i++) {
            const ch = chList[i];
            channels.get(ch)?.delete(socket);
            socket.write(encodeArray(['unsubscribe', ch, 0]));
          }
        } else if (cmd === 'PUBLISH') {
          const ch = args[1];
          const msg = args[2];
          const subs = channels.get(ch);
          let delivered = 0;
          if (subs) {
            const frame = encodeArray(['message', ch, msg]);
            for (const subSocket of subs) {
              if (!subSocket.destroyed) {
                subSocket.write(frame);
                delivered += 1;
              }
            }
          }
          socket.write(`:${delivered}\r\n`);
        } else if (cmd === 'GET') {
          const entry = getEntry(args[1]);
          socket.write(encodeBulkString(entry ? entry.value : null));
        } else if (cmd === 'SET') {
          const key = args[1];
          const val = args[2];
          let px = null;
          let nx = false;
          for (let i = 3; i < args.length; i++) {
            const opt = String(args[i]).toUpperCase();
            if (opt === 'PX' && args[i + 1]) {
              px = Number(args[i + 1]);
              i += 1;
            } else if (opt === 'NX') {
              nx = true;
            }
          }
          if (nx && getEntry(key) !== null) {
            socket.write('$-1\r\n');
          } else {
            store.set(key, {
              value: val,
              expiresAt: px !== null ? Date.now() + px : null,
            });
            socket.write('+OK\r\n');
          }
        } else if (cmd === 'EVAL') {
          const script = args[1] || '';
          const key = args[3];
          const owner = args[4];
          const ttlMs = args[5];
          const entry = getEntry(key);
          if (script.includes('PEXPIRE')) {
            if (entry && entry.value === owner) {
              entry.expiresAt = Date.now() + Number(ttlMs);
              socket.write(':1\r\n');
            } else {
              socket.write(':0\r\n');
            }
          } else if (script.includes('DEL')) {
            if (entry && entry.value === owner) {
              store.delete(key);
              socket.write(':1\r\n');
            } else {
              socket.write(':0\r\n');
            }
          } else {
            socket.write(':0\r\n');
          }
        } else {
          socket.write('-ERR unknown command\r\n');
        }
      }
    });
  });

  return {
    start(listenPort = 0) {
      return new Promise((resolve) => {
        server.listen(listenPort, '127.0.0.1', () => {
          const { port } = server.address();
          resolve(port);
        });
      });
    },
    stop() {
      return new Promise((resolve) => {
        for (const s of sockets) {
          s.destroy();
        }
        sockets.clear();
        channels.clear();
        server.close(() => resolve());
      });
    },
    clear() {
      store.clear();
    },
  };
}
