const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_WS_PAYLOAD = 8 * 1024;
const MAX_MSGS_PER_SEC = 40;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
};

// ---------------- Minimal RFC 6455 WebSocket Implementation ----------------

function encodeFrame(data, opcode = 0x1) {
  const payload = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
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

class WSClient {
  constructor(socket, id) {
    this.socket = socket;
    this.id = id;
    this.name = 'Player';
    this.roomCode = null;
    this.buffer = Buffer.alloc(0);
    this.fragments = [];
    this.fragmentSize = 0;
    this.fragmentOpcode = null;
    this.closed = false;
    this.handlers = {};
    this.msgWindowStart = Date.now();
    this.msgCount = 0;

    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._onClose());
    socket.on('error', () => this._onClose());
  }

  on(event, fn) {
    this.handlers[event] = fn;
  }

  emit(event, ...args) {
    if (this.handlers[event]) this.handlers[event](...args);
  }

  send(obj) {
    if (this.closed || this.socket.destroyed) return;
    try {
      this.socket.write(encodeFrame(JSON.stringify(obj), 0x1));
    } catch {
      this._onClose();
    }
  }

  _sendClose(code = 1000) {
    if (this.socket.destroyed) return;
    try {
      const payload = Buffer.alloc(2);
      payload.writeUInt16BE(code, 0);
      this.socket.write(encodeFrame(payload, 0x8));
    } catch {
      // ignore
    }
  }

  close(code = 1000) {
    if (this.closed) return;
    this._sendClose(code);
    try {
      this.socket.end();
    } catch {
      // ignore
    }
    this._onClose();
  }

  _fail(code = 1002) {
    if (this.closed) return;
    this._sendClose(code);
    try {
      this.socket.destroy();
    } catch {
      // ignore
    }
    this._onClose();
  }

  _onClose() {
    if (this.closed) return;
    this.closed = true;
    this.buffer = Buffer.alloc(0);
    this.fragments = [];
    this.emit('close');
  }

  _rateLimited() {
    const now = Date.now();
    if (now - this.msgWindowStart >= 1000) {
      this.msgWindowStart = now;
      this.msgCount = 0;
    }
    this.msgCount += 1;
    return this.msgCount > MAX_MSGS_PER_SEC;
  }

  _onData(chunk) {
    if (this.closed) return;
    if (this.buffer.length + chunk.length > MAX_WS_PAYLOAD * 2) {
      this._fail(1009);
      return;
    }
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (!this.closed && this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (rsv !== 0) {
        this._fail(1002);
        return;
      }
      if (!masked) {
        this._fail(1002);
        return;
      }
      const isControl = (opcode & 0x08) !== 0;
      if (isControl && (!fin || payloadLen > 125)) {
        this._fail(1002);
        return;
      }
      if (![0x0, 0x1, 0x8, 0x9, 0xa].includes(opcode)) {
        this._fail(1003);
        return;
      }

      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        const bigLen = this.buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_WS_PAYLOAD)) {
          this._fail(1009);
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > MAX_WS_PAYLOAD) {
        this._fail(1009);
        return;
      }

      const maskLen = 4;
      if (this.buffer.length < offset + maskLen + payloadLen) return;

      const mask = this.buffer.subarray(offset, offset + 4);
      const raw = this.buffer.subarray(offset + maskLen, offset + maskLen + payloadLen);
      const payload = Buffer.alloc(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        payload[i] = raw[i] ^ mask[i % 4];
      }
      this.buffer = this.buffer.subarray(offset + maskLen + payloadLen);

      if (opcode === 0x8) {
        const closeCode = payload.length >= 2 ? payload.readUInt16BE(0) : 1000;
        this.close(closeCode);
        return;
      }
      if (opcode === 0x9) {
        if (!this.closed && !this.socket.destroyed) {
          this.socket.write(encodeFrame(payload, 0xa));
        }
        continue;
      }
      if (opcode === 0xa) {
        continue;
      }

      // Data / continuation frames (RFC 6455 fragmentation support)
      let fullPayload = null;
      if (opcode === 0x0) {
        if (this.fragmentOpcode === null) {
          this._fail(1002);
          return;
        }
        this.fragmentSize += payload.length;
        if (this.fragmentSize > MAX_WS_PAYLOAD) {
          this._fail(1009);
          return;
        }
        this.fragments.push(payload);
        if (fin) {
          fullPayload = Buffer.concat(this.fragments);
          this.fragments = [];
          this.fragmentSize = 0;
          this.fragmentOpcode = null;
        }
      } else if (!fin) {
        if (this.fragmentOpcode !== null) {
          this._fail(1002);
          return;
        }
        this.fragmentOpcode = opcode;
        this.fragments = [payload];
        this.fragmentSize = payload.length;
      } else {
        if (this.fragmentOpcode !== null) {
          this._fail(1002);
          return;
        }
        fullPayload = payload;
      }

      if (fullPayload !== null) {
        if (this._rateLimited()) {
          this.send({ type: 'error', message: 'Slow down! Too many messages.' });
          continue;
        }
        let msg;
        try {
          msg = JSON.parse(fullPayload.toString('utf8'));
        } catch {
          continue;
        }
        this.emit('message', msg);
      }
    }
  }
}

// ---------------- Game Rooms & Logic ----------------

const rooms = new Map();
const quickQueue = [];
let clientSeq = 1;

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = '';
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
  } while (rooms.has(code));
  return code;
}

function sanitizeName(raw) {
  const trimmed = String(raw || '').trim().slice(0, 18);
  return trimmed || 'Player';
}

function createInitialStats() {
  return {
    runs: 0,
    ballsFaced: 0,
    wicketsLost: 0,
    fours: 0,
    sixes: 0,
    wicketsTaken: 0,
    history: [], // [{ batterPick, bowlerPick, outcome: 'run'|'out', runs }]
  };
}

function createRoom(host, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const code = generateRoomCode();
  const maxWickets = [1, 2, 3, 5].includes(Number(opts.maxWickets)) ? Number(opts.maxWickets) : 1;
  const maxBalls = [0, 6, 12, 18, 30].includes(Number(opts.maxBalls)) ? Number(opts.maxBalls) : 0; // 0 = unlimited until all out

  const room = {
    code,
    players: [host],
    settings: { maxWickets, maxBalls },
    phase: 'lobby', // lobby | toss_call | toss_throw | toss_decision | playing | innings_break | finished
    toss: {
      callerId: host.id,
      call: null, // 'odd' | 'even'
      picks: {},
      winnerId: null,
      lastResult: null,
    },
    innings: 1,
    batterId: null,
    bowlerId: null,
    target: null,
    currentRuns: 0,
    currentWickets: 0,
    currentBalls: 0,
    picks: {},
    stats: {},
    firstInningsSummary: null,
    lastReveal: null,
    winnerId: null,
    isTie: false,
    rematchVotes: new Set(),
    roundToken: 0,
    timers: [],
  };

  host.roomCode = code;
  rooms.set(code, room);
  return room;
}

function clearRoomTimers(room) {
  for (const t of room.timers) clearTimeout(t);
  room.timers = [];
}

function schedule(room, fn, ms) {
  const t = setTimeout(() => {
    room.timers = room.timers.filter((x) => x !== t);
    fn();
  }, ms);
  room.timers.push(t);
}

function broadcast(room, msg) {
  for (const p of room.players) {
    p.send(msg);
  }
}

function serializeRoomFor(room, viewerId) {
  const you = room.players.find((p) => p.id === viewerId) || null;
  const opp = room.players.find((p) => p.id !== viewerId) || null;

  return {
    code: room.code,
    phase: room.phase,
    settings: room.settings,
    you: you ? { id: you.id, name: you.name, isHost: room.players[0]?.id === you.id } : null,
    opponent: opp ? { id: opp.id, name: opp.name, isHost: room.players[0]?.id === opp.id } : null,
    toss: {
      callerId: room.toss.callerId,
      call: room.toss.call,
      winnerId: room.toss.winnerId,
      youPicked: room.toss.picks[viewerId] !== undefined,
      youPickValue: room.toss.picks[viewerId] ?? null,
      oppPicked: opp ? room.toss.picks[opp.id] !== undefined : false,
      lastResult: room.toss.lastResult,
    },
    innings: room.innings,
    batterId: room.batterId,
    bowlerId: room.bowlerId,
    target: room.target,
    currentRuns: room.currentRuns,
    currentWickets: room.currentWickets,
    currentBalls: room.currentBalls,
    youPicked: room.picks[viewerId] !== undefined,
    youPickValue: room.picks[viewerId] ?? null,
    oppPicked: opp ? room.picks[opp.id] !== undefined : false,
    lastReveal: room.lastReveal,
    firstInningsSummary: room.firstInningsSummary,
    stats: room.stats,
    winnerId: room.winnerId,
    isTie: room.isTie,
    rematchCount: room.rematchVotes.size,
    youVotedRematch: room.rematchVotes.has(viewerId),
  };
}

function pushState(room, event = 'state') {
  for (const p of room.players) {
    p.send({ type: event, state: serializeRoomFor(room, p.id) });
  }
}

function startMatch(room) {
  clearRoomTimers(room);
  room.stats = {};
  for (const p of room.players) {
    room.stats[p.id] = createInitialStats();
  }
  room.innings = 1;
  room.target = null;
  room.currentRuns = 0;
  room.currentWickets = 0;
  room.currentBalls = 0;
  room.firstInningsSummary = null;
  room.lastReveal = null;
  room.winnerId = null;
  room.isTie = false;
  room.picks = {};
  room.rematchVotes.clear();
  room.toss = {
    callerId: room.players[Math.floor(Math.random() * room.players.length)].id,
    call: null,
    picks: {},
    winnerId: null,
    lastResult: null,
  };
  room.phase = 'toss_call';
  pushState(room);
}

function beginInnings(room, inningsNumber, batterId, bowlerId) {
  room.innings = inningsNumber;
  room.batterId = batterId;
  room.bowlerId = bowlerId;
  room.currentRuns = 0;
  room.currentWickets = 0;
  room.currentBalls = 0;
  room.picks = {};
  room.lastReveal = null;
  room.phase = 'playing';
  room.roundToken++;
  pushState(room);
}

function resolveBall(room) {
  const batterId = room.batterId;
  const bowlerId = room.bowlerId;
  const batterPick = room.picks[batterId];
  const bowlerPick = room.picks[bowlerId];
  const isOut = batterPick === bowlerPick;

  room.currentBalls += 1;
  const batStats = room.stats[batterId];
  const bowlStats = room.stats[bowlerId];
  batStats.ballsFaced += 1;

  let outcome = 'run';
  let runsScored = 0;
  if (isOut) {
    outcome = 'out';
    room.currentWickets += 1;
    batStats.wicketsLost += 1;
    bowlStats.wicketsTaken += 1;
  } else {
    runsScored = batterPick;
    room.currentRuns += runsScored;
    batStats.runs += runsScored;
    if (runsScored === 4) batStats.fours += 1;
    if (runsScored === 6) batStats.sixes += 1;
  }

  batStats.history.push({ batterPick, bowlerPick, outcome, runs: runsScored });

  const allOut = room.currentWickets >= room.settings.maxWickets;
  const oversDone = room.settings.maxBalls > 0 && room.currentBalls >= room.settings.maxBalls;
  const targetChased = room.innings === 2 && room.currentRuns >= room.target;

  room.lastReveal = {
    seq: ++room.roundToken,
    batterId,
    bowlerId,
    batterPick,
    bowlerPick,
    outcome,
    runs: runsScored,
    allOut,
    oversDone,
    targetChased,
    ts: Date.now(),
  };

  room.picks = {};

  if (room.innings === 1 && (allOut || oversDone)) {
    room.target = room.currentRuns + 1;
    room.firstInningsSummary = {
      batterId,
      runs: room.currentRuns,
      wickets: room.currentWickets,
      balls: room.currentBalls,
      target: room.target,
      reason: allOut ? 'ALL OUT' : 'BALLS OVER',
    };
    room.phase = 'innings_break';
    pushState(room);
    schedule(room, () => {
      if (room.phase === 'innings_break' && room.players.length === 2) {
        beginInnings(room, 2, bowlerId, batterId);
      }
    }, 6800);
    return;
  }

  if (room.innings === 2 && (targetChased || allOut || oversDone)) {
    if (targetChased) {
      room.winnerId = batterId;
      room.isTie = false;
    } else if (room.currentRuns === room.target - 1) {
      room.winnerId = null;
      room.isTie = true;
    } else {
      room.winnerId = bowlerId;
      room.isTie = false;
    }
    room.phase = 'finished';
    pushState(room);
    return;
  }

  pushState(room);
}

function removeFromQueue(client) {
  for (let i = quickQueue.length - 1; i >= 0; i--) {
    if (quickQueue[i].client.id === client.id) quickQueue.splice(i, 1);
  }
}

function pruneQueue(excludeId = null) {
  for (let i = quickQueue.length - 1; i >= 0; i--) {
    const entry = quickQueue[i];
    if (entry.client.closed || entry.client.socket.destroyed || (excludeId && entry.client.id === excludeId)) {
      quickQueue.splice(i, 1);
    }
  }
}

function leaveCurrentRoom(client) {
  removeFromQueue(client);
  if (!client.roomCode) return;
  const room = rooms.get(client.roomCode);
  client.roomCode = null;
  if (!room) return;

  clearRoomTimers(room);
  room.players = room.players.filter((p) => p.id !== client.id);

  if (room.players.length === 0) {
    rooms.delete(room.code);
  } else {
    room.phase = 'lobby';
    room.rematchVotes.clear();
    broadcast(room, {
      type: 'opponent_left',
      message: `${client.name} left the match.`,
      state: serializeRoomFor(room, room.players[0].id),
    });
  }
}

function handleMessage(client, msg) {
  if (!msg || typeof msg.type !== 'string') return;

  switch (msg.type) {
    case 'create_room': {
      leaveCurrentRoom(client);
      client.name = sanitizeName(msg.name);
      const room = createRoom(client, msg.settings);
      pushState(room, 'room_created');
      break;
    }

    case 'join_room': {
      const code = String(msg.code || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        client.send({ type: 'error', message: `Room "${code}" not found.` });
        return;
      }
      if (room.players.some((p) => p.id === client.id)) {
        return;
      }
      if (room.players.length >= 2) {
        client.send({ type: 'error', message: `Room "${code}" is already full.` });
        return;
      }
      leaveCurrentRoom(client);
      client.name = sanitizeName(msg.name);
      room.players.push(client);
      client.roomCode = code;
      startMatch(room);
      break;
    }

    case 'quick_match': {
      leaveCurrentRoom(client);
      client.name = sanitizeName(msg.name);
      const settings = msg.settings && typeof msg.settings === 'object' ? msg.settings : {};
      pruneQueue(client.id);
      if (quickQueue.length > 0) {
        const oppEntry = quickQueue.shift();
        const room = createRoom(oppEntry.client, oppEntry.settings);
        room.players.push(client);
        client.roomCode = room.code;
        startMatch(room);
      } else {
        quickQueue.push({ client, settings });
        client.send({ type: 'queued', settings, message: 'Waiting for another player...' });
      }
      break;
    }

    case 'cancel_queue': {
      removeFromQueue(client);
      client.send({ type: 'queue_cancelled' });
      break;
    }

    case 'leave_room': {
      leaveCurrentRoom(client);
      client.send({ type: 'left_room' });
      break;
    }

    case 'toss_call': {
      const room = rooms.get(client.roomCode);
      if (!room || room.phase !== 'toss_call') return;
      if (client.id !== room.toss.callerId) return;
      if (msg.call !== 'odd' && msg.call !== 'even') return;
      room.toss.call = msg.call;
      room.toss.picks = {};
      room.phase = 'toss_throw';
      pushState(room);
      break;
    }

    case 'toss_pick': {
      const room = rooms.get(client.roomCode);
      if (!room || room.phase !== 'toss_throw') return;
      const val = Number(msg.value);
      if (!Number.isInteger(val) || val < 1 || val > 6) return;
      if (room.toss.picks[client.id] !== undefined) return;
      room.toss.picks[client.id] = val;

      if (Object.keys(room.toss.picks).length === 2) {
        const [p1, p2] = room.players;
        const v1 = room.toss.picks[p1.id];
        const v2 = room.toss.picks[p2.id];
        const sum = v1 + v2;
        const parity = sum % 2 === 0 ? 'even' : 'odd';
        const callerWon = parity === room.toss.call;
        const winnerId = callerWon
          ? room.toss.callerId
          : room.players.find((p) => p.id !== room.toss.callerId).id;

        room.toss.winnerId = winnerId;
        room.toss.lastResult = {
          picks: { [p1.id]: v1, [p2.id]: v2 },
          sum,
          parity,
          call: room.toss.call,
          callerId: room.toss.callerId,
          winnerId,
        };
        room.phase = 'toss_decision';
      }
      pushState(room);
      break;
    }

    case 'toss_decision': {
      const room = rooms.get(client.roomCode);
      if (!room || room.phase !== 'toss_decision') return;
      if (client.id !== room.toss.winnerId) return;
      if (msg.choice !== 'bat' && msg.choice !== 'bowl') return;
      const otherId = room.players.find((p) => p.id !== client.id).id;
      const batterId = msg.choice === 'bat' ? client.id : otherId;
      const bowlerId = msg.choice === 'bat' ? otherId : client.id;
      beginInnings(room, 1, batterId, bowlerId);
      break;
    }

    case 'pick': {
      const room = rooms.get(client.roomCode);
      if (!room || room.phase !== 'playing') return;
      const val = Number(msg.value);
      if (!Number.isInteger(val) || val < 1 || val > 6) return;
      if (room.picks[client.id] !== undefined) return;
      room.picks[client.id] = val;

      if (Object.keys(room.picks).length === 2) {
        resolveBall(room);
      } else {
        pushState(room);
      }
      break;
    }

    case 'start_second_innings': {
      const room = rooms.get(client.roomCode);
      if (!room || room.phase !== 'innings_break') return;
      clearRoomTimers(room);
      beginInnings(room, 2, room.bowlerId, room.batterId);
      break;
    }

    case 'rematch': {
      const room = rooms.get(client.roomCode);
      if (!room || room.phase !== 'finished' || room.players.length < 2) return;
      room.rematchVotes.add(client.id);
      if (room.rematchVotes.size === 2) {
        startMatch(room);
      } else {
        pushState(room);
      }
      break;
    }

    case 'reaction': {
      const room = rooms.get(client.roomCode);
      if (!room) return;
      const allowed = ['🔥', '😂', '😱', '👏', '🏏', '💀', '👍', '😎'];
      if (!allowed.includes(msg.emoji)) return;
      broadcast(room, {
        type: 'reaction',
        fromId: client.id,
        fromName: client.name,
        emoji: msg.emoji,
      });
      break;
    }
  }
}

// ---------------- HTTP + Upgrade Server ----------------

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/health') {
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size, queued: quickQueue.length }));
    return;
  }

  const filePath = path.resolve(PUBLIC_DIR, '.' + (urlPath === '/' ? '/index.html' : urlPath));
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = path.extname(filePath);
    const cacheHeader = ext === '.html' ? 'no-cache' : 'public, max-age=3600';
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': cacheHeader,
    });
    res.end(content);
  });
});

const clients = new Set();

// Heartbeat ping every 25s so Render / mobile proxies never drop idle Quick Match sockets
setInterval(() => {
  for (const c of clients) {
    if (c.closed || c.socket.destroyed) {
      clients.delete(c);
      leaveCurrentRoom(c);
      continue;
    }
    try {
      c.socket.write(encodeFrame(Buffer.alloc(0), 0x9));
    } catch {
      c._onClose();
    }
  }
}, 25000).unref();

server.on('upgrade', (req, socket, head) => {
  const key = req.headers['sec-websocket-key'];
  const upgradeHdr = String(req.headers.upgrade || '').toLowerCase();
  const connHdr = String(req.headers.connection || '').toLowerCase();
  const versionHdr = String(req.headers['sec-websocket-version'] || '');

  if (req.method !== 'GET' || !key || upgradeHdr !== 'websocket' || !connHdr.includes('upgrade')) {
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    socket.destroy();
    return;
  }
  if (versionHdr !== '13') {
    socket.write('HTTP/1.1 426 Upgrade Required\r\nSec-WebSocket-Version: 13\r\n\r\n');
    socket.destroy();
    return;
  }

  const accept = crypto
    .createHash('sha1')
    .update(key + WS_MAGIC)
    .digest('base64');

  const headers = [
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '',
    '',
  ];
  socket.write(headers.join('\r\n'));

  const client = new WSClient(socket, `p${clientSeq++}`);
  clients.add(client);
  client.send({ type: 'welcome', id: client.id });
  client.on('message', (msg) => handleMessage(client, msg));
  client.on('close', () => {
    clients.delete(client);
    leaveCurrentRoom(client);
  });
  if (head && head.length > 0) {
    client._onData(head);
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`🏏 Hand Cricket running at http://localhost:${PORT}`);
});
