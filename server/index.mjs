import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const PORT = Number(process.env.PORT || 3001);
const HOST = '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
  '.glb': 'model/gltf-binary',
  '.aac': 'audio/aac',
};

const SLOT_COLORS = ['#5b9bff', '#3fc07a', '#f59e0b', '#a855f7'];
const MAX_PLAYERS = 4;

/** @type {Map<string, any>} */
const rooms = new Map();
/** @type {Map<string, { id: string, send: (obj: any) => void, room: any }>} */
const clients = new Map();
let nextClientId = 1;

function randomRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? randomRoomCode() : code;
}

// 可選的法師（玩家狀態裡帶上來；其他值一律忽略）
const AVATARS = new Set(['headspin', 'qinghai', 'kemusan']);

function serializeRoom(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    bossIndex: room.bossIndex,
    phase: room.phase,
    hpScale: room.hpScale,
    players: Array.from(room.players.values()).map((p) => ({
      id: p.id,
      name: p.name,
      slot: p.slot,
      color: p.color,
      isHost: p.id === room.hostId,
      hp: p.hp,
      maxHp: p.maxHp,
      shield: p.shield,
      guarding: p.guarding,
      sealQueue: p.sealQueue,
      activeSeal: p.activeSeal,
      totalDamage: p.totalDamage,
      avatar: p.avatar || 'headspin',
      down: Boolean(p.down),
    })),
  };
}

function broadcastRoom(room, payload, excludeId = null) {
  for (const p of room.players.values()) {
    if (excludeId && p.id === excludeId) continue;
    p.client.send(payload);
  }
}

function findFreeSlot(room) {
  const used = new Set(Array.from(room.players.values()).map((p) => p.slot));
  for (let i = 0; i < MAX_PLAYERS; i++) {
    if (!used.has(i)) return i;
  }
  return -1;
}

function leaveClientRoom(client) {
  if (!client || !client.room) return;
  const room = client.room;
  client.room = null;
  room.players.delete(client.id);

  if (room.players.size === 0) {
    rooms.delete(room.code);
    return;
  }

  if (room.hostId === client.id) {
    const nextHost = room.players.values().next().value;
    if (nextHost) room.hostId = nextHost.id;
  }

  broadcastRoom(room, { type: 'room_update', room: serializeRoom(room) });
}

/** 每秒最多接受幾則這類訊息（超過就丟掉，累積太多次就斷線） */
const RATE_LIMITS = {
  player_state: 12,
  coop_spell: 8,
  coop_seal_break: 6,
  host_command: 20,
  host_sync: 12,
  default: 40,
};
const SEAL_IDS = new Set(['fire', 'water', 'thunder', 'earth']);
const HOST_COMMANDS = new Set(['start', 'next_stage', 'set_stage', 'boss_attack', 'set_hp_scale']);
const clampNum = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : undefined);
const cleanSeal = (v) => (SEAL_IDS.has(v) ? v : undefined);

/** 簡單的每客戶端速率限制：超過上限的訊息直接忽略（不影響遊戲，只擋異常流量） */
function allowMessage(client, type) {
  const now = Date.now();
  if (!client.rate || now - client.rate.at > 1000) {
    client.rate = { at: now, counts: new Map(), strikes: client.rate?.strikes || 0 };
  }
  const n = (client.rate.counts.get(type) || 0) + 1;
  client.rate.counts.set(type, n);
  const ok = n <= (RATE_LIMITS[type] || RATE_LIMITS.default);
  if (!ok) {
    client.rate.strikes += 1;
    if (client.rate.strikes === 300) {
      client.send({ type: 'error', message: '偵測到異常流量，已忽略多餘的訊息。' });
    }
  }
  return ok;
}

function handleClientMessage(client, msg) {
  if (!client || !msg || typeof msg !== 'object') return;
  const type = typeof msg.type === 'string' ? msg.type.slice(0, 24) : '';
  if (!allowMessage(client, type)) return;
  const clientId = client.id;

  if (msg.type === 'create_room') {
    leaveClientRoom(client);
    const code = randomRoomCode();
    const name = String(msg.name || '房主法師').trim().slice(0, 14) || '房主法師';
    const room = {
      code,
      hostId: clientId,
      bossIndex: Number(msg.bossIndex || 0),
      phase: 'ready',
      hpScale: 1.0,
      players: new Map(),
    };
    room.players.set(clientId, {
      id: clientId,
      name,
      slot: 0,
      color: SLOT_COLORS[0],
      client,
      hp: 220,
      maxHp: 220,
      shield: 25,
      guarding: false,
      sealQueue: [],
      activeSeal: null,
      totalDamage: 0,
    });
    rooms.set(code, room);
    client.room = room;
    client.send({ type: 'room_joined', clientId, room: serializeRoom(room) });
    return;
  }

  if (msg.type === 'join_room') {
    const code = String(msg.code || '').trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) {
      client.send({ type: 'error', message: `找不到房間「${code}」，請確認房號是否正確。` });
      return;
    }
    if (room.players.size >= MAX_PLAYERS) {
      client.send({ type: 'error', message: `房間「${code}」已滿（上限 ${MAX_PLAYERS} 人）。` });
      return;
    }
    leaveClientRoom(client);
    const slot = findFreeSlot(room);
    const name = String(msg.name || `隊友 #${slot + 1}`).trim().slice(0, 14) || `隊友 #${slot + 1}`;
    room.players.set(clientId, {
      id: clientId,
      name,
      slot,
      color: SLOT_COLORS[slot % SLOT_COLORS.length],
      client,
      hp: 220,
      maxHp: 220,
      shield: 25,
      guarding: false,
      sealQueue: [],
      activeSeal: null,
      totalDamage: 0,
    });
    room.hpScale = Number((1 + (room.players.size - 1) * 0.6).toFixed(1));
    client.room = room;

    client.send({ type: 'room_joined', clientId, room: serializeRoom(room) });
    broadcastRoom(room, { type: 'room_update', room: serializeRoom(room) });
    return;
  }

  if (msg.type === 'leave_room') {
    leaveClientRoom(client);
    client.send({ type: 'room_left' });
    return;
  }

  const room = client.room;
  if (!room) return;
  const player = room.players.get(clientId);
  if (!player) return;

  if (msg.type === 'player_state') {
    // 只接受合理範圍：血量、護盾、傷害都不能亂填
    const hp = clampNum(msg.hp, 0, 9999);
    const maxHp = clampNum(msg.maxHp, 1, 9999);
    const shield = clampNum(msg.shield, 0, 9999);
    const totalDamage = clampNum(msg.totalDamage, 0, 9_999_999);
    if (hp !== undefined) player.hp = hp;
    if (maxHp !== undefined) player.maxHp = maxHp;
    if (shield !== undefined) player.shield = shield;
    if (typeof msg.guarding === 'boolean') player.guarding = msg.guarding;
    if (Array.isArray(msg.sealQueue)) player.sealQueue = msg.sealQueue.filter((x) => SEAL_IDS.has(x)).slice(0, 3);
    if (msg.activeSeal !== undefined) player.activeSeal = cleanSeal(msg.activeSeal) ?? null;
    if (totalDamage !== undefined) player.totalDamage = totalDamage;
    if (typeof msg.avatar === 'string' && AVATARS.has(msg.avatar)) player.avatar = msg.avatar;
    if (typeof msg.down === 'boolean') player.down = msg.down;
    broadcastRoom(room, { type: 'room_update', room: serializeRoom(room) });
    return;
  }

  if (msg.type === 'host_sync' && room.hostId === clientId) {
    const bossIndex = clampNum(msg.bossIndex, 0, 9);
    const hpScale = clampNum(msg.hpScale, 0.25, 5);
    if (bossIndex !== undefined) room.bossIndex = Math.round(bossIndex);
    if (typeof msg.phase === 'string') room.phase = msg.phase.slice(0, 16);
    if (hpScale !== undefined) room.hpScale = hpScale;
    broadcastRoom(
      room,
      { type: 'boss_sync', bossState: msg.bossState, hpScale: room.hpScale },
      clientId
    );
    return;
  }

  if (msg.type === 'host_command' && room.hostId === clientId) {
    if (!HOST_COMMANDS.has(msg.command)) return;
    const bossIndex = clampNum(msg.bossIndex, 0, 9);
    const hpScale = clampNum(msg.hpScale, 0.25, 5);
    if (bossIndex !== undefined) room.bossIndex = Math.round(bossIndex);
    if (hpScale !== undefined) room.hpScale = hpScale;
    broadcastRoom(room, {
      type: 'host_command',
      command: msg.command,
      bossIndex: msg.bossIndex,
      hpScale: room.hpScale,
      damage: clampNum(msg.damage, 0, 999),
      intentName: typeof msg.intentName === 'string' ? msg.intentName.slice(0, 40) : undefined,
      heavy: msg.heavy,
      // 招式細節（連擊段數、落雨、語音、封印）；只轉合法值
      style: ['normal', 'combo', 'rain'].includes(msg.style) ? msg.style : undefined,
      quiet: msg.quiet === true || undefined,
      voice: typeof msg.voice === 'string' ? msg.voice.slice(0, 24) : undefined,
      lockSeal: ['fire', 'water', 'thunder', 'earth'].includes(msg.lockSeal) ? msg.lockSeal : undefined,
      lockSec: typeof msg.lockSec === 'number' ? Math.max(0, Math.min(10, msg.lockSec)) : undefined,
    }, clientId); // 不要再送回房主自己：房主本地已經套用過（以前會重複扣血、重複開局）
    return;
  }

  if (msg.type === 'coop_spell') {
    let spellDamage = clampNum(msg.damage, 0, 5000) || 0;
    // 隊友聯動：1.5 秒內有另一位隊友施放同屬性，傷害 +30%
    const nowSpell = Date.now();
    const last = room.lastSpell;
    const isCombo =
      Boolean(last) &&
      last.fromId !== clientId &&
      last.element === msg.element &&
      nowSpell - last.at < 1500;
    if (isCombo) spellDamage = Math.round(spellDamage * 1.3);
    room.lastSpell = { fromId: clientId, element: msg.element, at: nowSpell, name: player.name };
    if (spellDamage > 0) player.totalDamage = Math.min(9_999_999, player.totalDamage + spellDamage);
    broadcastRoom(
      room,
      {
        type: 'coop_spell',
        fromId: clientId,
        fromName: player.name,
        fromSlot: player.slot,
        fromColor: player.color,
        spellName: typeof msg.spellName === 'string' ? msg.spellName.slice(0, 24) : undefined,
        element: typeof msg.element === 'string' ? msg.element.slice(0, 12) : undefined,
        color: typeof msg.color === 'string' ? msg.color.slice(0, 16) : undefined,
        damage: spellDamage,
        combo: isCombo || undefined,
        comboWith: isCombo && last ? last.name : undefined,
        armorBreak: clampNum(msg.armorBreak, 0, 999) || 0,
        isCrit: Boolean(msg.isCrit),
        isUltimate: Boolean(msg.isUltimate),
        voiceMult: clampNum(msg.voiceMult, 0.5, 2) || 1,
        healAll: clampNum(msg.healAll, 0, 999) || 0,
        shieldAll: clampNum(msg.shieldAll, 0, 999) || 0,
      },
      clientId
    );
    broadcastRoom(room, { type: 'room_update', room: serializeRoom(room) });
    return;
  }

  if (msg.type === 'coop_seal_break') {
    if (!cleanSeal(msg.seal)) return;
    broadcastRoom(
      room,
      {
        type: 'coop_seal_break',
        fromId: clientId,
        fromName: player.name,
        seal: msg.seal,
      },
      clientId
    );
  }
}

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(urlObj.pathname);

  if (pathname === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size, clients: clients.size }));
    return;
  }

  if (pathname === '/api/rooms') {
    const list = Array.from(rooms.values()).map((r) => {
      const host = r.players.get(r.hostId);
      return {
        code: r.code,
        hostName: host?.name || 'Host',
        playerCount: r.players.size,
        maxPlayers: MAX_PLAYERS,
        bossIndex: r.bossIndex,
        phase: r.phase,
      };
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ rooms: list }));
    return;
  }

  // ---- HTTP Server-Sent Events (SSE) Transport (100% proxy/iframe/webview compatible!) ----
  if (pathname === '/api/stream' && req.method === 'GET') {
    const clientId = `p_${nextClientId++}`;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const client = {
      id: clientId,
      room: null,
      send: (obj) => {
        if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify(obj)}\n\n`);
        }
      },
    };
    clients.set(clientId, client);
    client.send({ type: 'welcome', clientId });

    const keepAlive = setInterval(() => {
      if (!res.writableEnded) res.write(': ping\n\n');
    }, 15000);

    req.on('close', () => {
      clearInterval(keepAlive);
      leaveClientRoom(client);
      clients.delete(clientId);
    });
    return;
  }

  if (pathname === '/api/msg' && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 65536) req.destroy();
    });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(body || '{}');
        const client = clients.get(String(parsed.clientId || ''));
        if (!client) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Unknown client session' }));
          return;
        }
        handleClientMessage(client, parsed.payload);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON' }));
      }
    });
    return;
  }

  // ---- Static file serving from dist/ ----
  let filePath = path.join(DIST_DIR, pathname === '/' ? 'index.html' : pathname);
  if (!filePath.startsWith(DIST_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST_DIR, 'index.html');
  }

  if (!fs.existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Build dist/ not found. Run npm run build first.');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
  });
  fs.createReadStream(filePath).pipe(res);
});

// ---- Native WebSocket Transport (/ws) ----
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  const clientId = `p_${nextClientId++}`;
  const client = {
    id: clientId,
    room: null,
    send: (obj) => {
      if (ws.readyState === 1) {
        ws.send(JSON.stringify(obj));
      }
    },
  };
  clients.set(clientId, client);
  client.send({ type: 'welcome', clientId });

  ws.on('message', (raw) => {
    try {
      handleClientMessage(client, JSON.parse(String(raw)));
    } catch {
      // ignore malformed frames
    }
  });

  ws.on('close', () => {
    leaveClientRoom(client);
    clients.delete(clientId);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`[HandSeal Arena] Server listening on http://${HOST}:${PORT} (WS /ws + SSE /api/stream)`);
});
