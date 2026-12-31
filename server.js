/* Zero-dependency HTTP + RFC 6455 WebSocket 4-Player Room Server for HOTBOX */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const PORT = Number(process.env.PORT) || 4173;
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = __dirname;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

// ---------------- Minimal RFC 6455 WebSocket helpers ----------------
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function encodeFrame(str, opcode = 0x1) {
  const payload = Buffer.from(str, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function sendWS(client, obj) {
  if (!client || client.closed || !client.socket.writable) return;
  try {
    client.socket.write(encodeFrame(JSON.stringify(obj), 0x1));
  } catch (_) {}
}

function attachWS(socket, onMessage, onClose) {
  const client = { socket, closed: false, buf: Buffer.alloc(0), frag: [] };
  socket.setNoDelay(true);

  socket.on('data', (chunk) => {
    client.buf = Buffer.concat([client.buf, chunk]);
    while (client.buf.length >= 2) {
      const b0 = client.buf[0];
      const b1 = client.buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;

      if (len === 126) {
        if (client.buf.length < 4) return;
        len = client.buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (client.buf.length < 10) return;
        const big = client.buf.readBigUInt64BE(2);
        if (big > 2n * 1024n * 1024n) { socket.destroy(); return; }
        len = Number(big);
        off = 10;
      }

      const maskOff = off;
      if (masked) off += 4;
      if (client.buf.length < off + len) return;

      let payload = client.buf.subarray(off, off + len);
      if (masked) {
        const mask = client.buf.subarray(maskOff, maskOff + 4);
        const out = Buffer.allocUnsafe(len);
        for (let i = 0; i < len; i++) out[i] = payload[i] ^ mask[i & 3];
        payload = out;
      }
      client.buf = client.buf.subarray(off + len);

      if (opcode === 0x8) {
        // close
        if (!client.closed) {
          client.closed = true;
          try { socket.end(Buffer.from([0x88, 0x00])); } catch (_) {}
          onClose(client);
        }
        return;
      }
      if (opcode === 0x9) {
        // ping -> pong
        try {
          const pong = Buffer.concat([Buffer.from([0x8a, payload.length]), payload]);
          socket.write(pong);
        } catch (_) {}
        continue;
      }
      if (opcode === 0xa) continue; // pong

      if (opcode === 0x1 || opcode === 0x2) {
        client.frag = [payload];
      } else if (opcode === 0x0) {
        client.frag.push(payload);
      }
      if (fin && client.frag.length > 0) {
        const text = Buffer.concat(client.frag).toString('utf8');
        client.frag = [];
        try {
          onMessage(client, JSON.parse(text));
        } catch (_) {}
      }
    }
  });

  const cleanup = () => {
    if (client.closed) return;
    client.closed = true;
    onClose(client);
  };
  socket.on('close', cleanup);
  socket.on('error', cleanup);
  return client;
}

// ---------------- 4-Player Room Logic ----------------
const rooms = new Map(); // code -> room
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function makeRoomCode() {
  for (let t = 0; t < 40; t++) {
    let code = '';
    for (let i = 0; i < 4; i++) code += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
    if (!rooms.has(code)) return code;
  }
  return String(Date.now()).slice(-4);
}

function publicRoomState(room) {
  return {
    type: 'room',
    code: room.code,
    started: room.started,
    hostSlot: room.hostSlot,
    cfg: room.cfg,
    players: room.slots.map((c, idx) => c ? {
      slot: idx + 1,
      name: c.name,
      ready: !!c.ready,
      isHost: (idx + 1) === room.hostSlot,
    } : null),
  };
}

function broadcast(room, obj, exclude = null) {
  const frame = encodeFrame(JSON.stringify(obj), 0x1);
  for (const c of room.slots) {
    if (!c || c === exclude || c.closed || !c.socket.writable) continue;
    try { c.socket.write(frame); } catch (_) {}
  }
}

function leaveRoom(client) {
  const code = client.roomCode;
  if (!code) return;
  const room = rooms.get(code);
  client.roomCode = null;
  if (!room) return;
  const idx = client.slot - 1;
  if (room.slots[idx] === client) room.slots[idx] = null;

  const remaining = room.slots.filter(Boolean);
  if (remaining.length === 0) {
    rooms.delete(code);
    return;
  }

  // If host left during lobby, promote next player; if in-game, return everyone to lobby cleanly
  if (client.slot === room.hostSlot) {
    const nextHost = remaining[0];
    room.hostSlot = nextHost.slot;
    if (room.started) {
      room.started = false;
      broadcast(room, { type: 'host_left', msg: '房主已断开，已返回房间大厅（新房主已移交）' });
    }
  } else if (room.started) {
    const hostClient = room.slots[room.hostSlot - 1];
    sendWS(hostClient, { type: 'peer_left', slot: client.slot, name: client.name });
  }
  broadcast(room, publicRoomState(room));
}

function handleMessage(client, msg) {
  if (!msg || typeof msg.type !== 'string') return;

  if (msg.type === 'ping') {
    sendWS(client, { type: 'pong', t: msg.t });
    return;
  }

  if (msg.type === 'create') {
    leaveRoom(client);
    const code = makeRoomCode();
    client.name = String(msg.name || 'P1').slice(0, 10);
    client.slot = 1;
    client.ready = true;
    client.roomCode = code;
    const room = {
      code,
      started: false,
      hostSlot: 1,
      cfg: {
        map: msg.map === 'subway' ? 'subway' : 'store',
        ff: ['off', 'bounce', 'hard'].includes(msg.ff) ? msg.ff : 'bounce',
      },
      slots: [client, null, null, null],
    };
    rooms.set(code, room);
    sendWS(client, { type: 'joined', code, slot: 1, isHost: true });
    broadcast(room, publicRoomState(room));
    return;
  }

  if (msg.type === 'join') {
    const code = String(msg.code || '').toUpperCase().trim();
    const room = rooms.get(code);
    if (!room) {
      sendWS(client, { type: 'error', msg: `找不到房间 ${code}` });
      return;
    }
    if (room.started) {
      sendWS(client, { type: 'error', msg: `房间 ${code} 已经开打了，请等本局结束` });
      return;
    }
    const freeIdx = room.slots.findIndex((s) => s === null);
    if (freeIdx === -1) {
      sendWS(client, { type: 'error', msg: `房间 ${code} 已满（4/4）` });
      return;
    }
    leaveRoom(client);
    client.name = String(msg.name || `P${freeIdx + 1}`).slice(0, 10);
    client.slot = freeIdx + 1;
    client.ready = true;
    client.roomCode = code;
    room.slots[freeIdx] = client;
    sendWS(client, { type: 'joined', code, slot: client.slot, isHost: false });
    broadcast(room, publicRoomState(room));
    return;
  }

  if (msg.type === 'leave') {
    leaveRoom(client);
    sendWS(client, { type: 'left' });
    return;
  }

  const room = client.roomCode ? rooms.get(client.roomCode) : null;
  if (!room) return;

  if (msg.type === 'cfg' && client.slot === room.hostSlot && !room.started) {
    if (msg.map === 'store' || msg.map === 'subway') room.cfg.map = msg.map;
    if (['off', 'bounce', 'hard'].includes(msg.ff)) room.cfg.ff = msg.ff;
    broadcast(room, publicRoomState(room));
    return;
  }

  if (msg.type === 'start' && client.slot === room.hostSlot && !room.started) {
    room.started = true;
    const activeSlots = room.slots
      .map((c, idx) => c ? { slot: idx + 1, name: c.name } : null)
      .filter(Boolean);
    broadcast(room, { type: 'start', cfg: room.cfg, players: activeSlots, hostSlot: room.hostSlot });
    return;
  }

  if (msg.type === 'back_lobby' && client.slot === room.hostSlot) {
    room.started = false;
    broadcast(room, { type: 'back_lobby' });
    broadcast(room, publicRoomState(room));
    return;
  }

  // Real-time gameplay relay
  if (msg.type === 'input' && client.slot !== room.hostSlot) {
    const host = room.slots[room.hostSlot - 1];
    sendWS(host, { type: 'input', slot: client.slot, d: msg.d });
    return;
  }

  if (msg.type === 'state' && client.slot === room.hostSlot) {
    broadcast(room, { type: 'state', d: msg.d }, client);
    return;
  }

  if (msg.type === 'vote') {
    broadcast(room, { type: 'vote', slot: client.slot, idx: msg.idx });
    return;
  }

  if (msg.type === 'term_open' && client.slot === room.hostSlot) {
    broadcast(room, { type: 'term_open', choices: msg.choices, heat: msg.heat }, client);
    return;
  }

  if (msg.type === 'term_close' && client.slot === room.hostSlot) {
    broadcast(room, { type: 'term_close', msg: msg.msg, waveIdx: msg.waveIdx, mods: msg.mods }, client);
    return;
  }

  if (msg.type === 'run_end' && client.slot === room.hostSlot) {
    room.started = false;
    broadcast(room, { type: 'run_end', d: msg.d }, client);
    broadcast(room, publicRoomState(room));
    return;
  }

  if (msg.type === 'list_rooms') {
    sendWS(client, {
      type: 'rooms',
      list: [...rooms.values()].map((r) => ({ code: r.code, count: r.slots.filter(Boolean).length, started: r.started })),
    });
  }
}

// Strict public static allowlist — prevents sibling-prefix traversal & hiding server/test files
const ALLOWED_STATIC = new Set([
  'index.html',
  'style.css',
  'audio.js',
  'data.js',
  'systems.js',
  'net.js',
  'game.js',
]);

// ---------------- HTTP Static File Server ----------------
const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    return;
  }
  const safePath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  if (!ALLOWED_STATIC.has(safePath)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  const fullPath = path.join(ROOT, safePath);
  fs.readFile(fullPath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(data);
  });
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  attachWS(socket, handleMessage, leaveRoom);
});

server.listen(PORT, HOST, () => {
  console.log(`\nHOTBOX 4-Player Server running:`);
  console.log(`  Local: http://127.0.0.1:${PORT}`);
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const ni of nets[name] || []) {
      if (ni.family === 'IPv4' && !ni.internal) {
        console.log(`  LAN:   http://${ni.address}:${PORT}`);
      }
    }
  }
  console.log(`\nPress Ctrl+C to stop.\n`);
});
