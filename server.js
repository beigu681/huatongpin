'use strict';

/*
 * 画同频 · 双人你画我猜服务端
 * 零第三方依赖，仅使用 Node.js 内置模块；房间数据保存在内存中。
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const DATA = require('./public/words.js');

const PUBLIC_DIR = path.join(__dirname, 'public');
const ROUNDS_PER_GAME = 4;
const ROUND_SECONDS = Math.max(1, Math.min(120, Math.floor(Number(process.env.ROUND_SECONDS) || 60)));
const ROUND_MS = ROUND_SECONDS * 1000;
const ROOM_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_ROOMS = 600;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_STROKES = 260;
const MAX_POINTS = 14000;
const MAX_POINTS_PER_APPEND = 180;
const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const PALETTE = ['#33232c', '#f26b50', '#e1a72f', '#58a478', '#5c8fdb', '#9270d3', '#996a4c', '#fffdf8'];
const SIZES = [8, 16, 28];
const WORD_MAP = {};
DATA.WORDS.forEach((word) => { WORD_MAP[word.id] = word; });
const rooms = new Map();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8'
};
const BASE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
};

class HttpError extends Error {
  constructor(status, code, message) {
    super(message || code);
    this.status = status;
    this.code = code;
  }
}

/* ---------- 工具 ---------- */
function normalizeName(value) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(text).slice(0, 8).join('');
}
function normalizeAnswer(value) {
  if (typeof value !== 'string') return '';
  return value.toLowerCase().replace(/[\s，。！？、,.!?~～·…—\-_"'“”‘’（）()【】\[\]《》<>]/g, '');
}
function makeToken() { return crypto.randomBytes(18).toString('base64url'); }
function tokenMatches(expected, supplied) {
  if (typeof expected !== 'string' || typeof supplied !== 'string') return false;
  const a = Buffer.from(expected); const b = Buffer.from(supplied);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function shuffle(list) {
  const arr = list.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
  }
  return arr;
}
function randomCode() {
  let code = '';
  for (let i = 0; i < 4; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return code;
}
function isOnline(player) { return player.streams.size > 0 || Date.now() - player.lastSeen < 10000; }
function touch(room) { room.version += 1; room.updatedAt = Date.now(); }
function currentRound(room) { return room.rounds[room.roundIndex] || null; }
function clampPoint(point) {
  if (!Array.isArray(point) || point.length !== 2) return null;
  const x = Number(point[0]); const y = Number(point[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return [Math.round(Math.max(0, Math.min(1000, x))), Math.round(Math.max(0, Math.min(1000, y)))];
}
function totalPoints(round) {
  let n = 0;
  for (const s of round.strokes) n += s.points.length;
  return n;
}
function copyStrokes(strokes) {
  return strokes.map((s) => ({ id: s.id, color: s.color, size: s.size, points: s.points.map((p) => [p[0], p[1]]) }));
}

/* ---------- 房间与游戏状态 ---------- */
function createRoom(hostName) {
  if (rooms.size >= MAX_ROOMS) throw new HttpError(503, 'ROOM_LIMIT', '房间暂时有点多，请稍后再试');
  let code = randomCode(); let guard = 0;
  while (rooms.has(code) && guard < 100) { code = randomCode(); guard++; }
  if (rooms.has(code)) throw new HttpError(503, 'ROOM_LIMIT', '房间暂时有点多，请稍后再试');
  const now = Date.now();
  const room = {
    code, createdAt: now, updatedAt: now, version: 0, gameNumber: 0, phase: 'lobby',
    roundIndex: 0, rounds: [], wordPlan: [], recentWordIds: [], result: null, finishedAt: 0,
    rematch: [false, false], timer: null,
    players: [{ name: hostName, token: makeToken(), lastSeen: now, streams: new Set(), ready: false }]
  };
  rooms.set(code, room);
  return room;
}
function playerByToken(room, token) {
  if (!room || typeof token !== 'string' || !token) return null;
  for (let i = 0; i < room.players.length; i++) {
    if (tokenMatches(room.players[i].token, token)) return { player: room.players[i], seat: i };
  }
  return null;
}
function pickWordPlan(room) {
  const recent = new Set(room.recentWordIds || []);
  const cats = shuffle(DATA.CATEGORIES.map((c) => c.key)).slice(0, ROUNDS_PER_GAME);
  const picked = cats.map((key) => {
    const all = DATA.WORDS.filter((w) => w.category === key);
    const fresh = all.filter((w) => !recent.has(w.id));
    const pool = fresh.length ? fresh : all;
    return pool[crypto.randomInt(pool.length)];
  });
  room.recentWordIds = Array.from(new Set(picked.map((w) => w.id).concat(room.recentWordIds || []))).slice(0, 24);
  return picked.map((w) => w.id);
}
function clearRoundTimer(room) {
  if (room.timer) { clearTimeout(room.timer); room.timer = null; }
}
function scheduleRoundTimer(room, round) {
  clearRoundTimer(room);
  room.timer = setTimeout(() => {
    if (rooms.get(room.code) !== room) return;
    if (room.phase !== 'playing' || currentRound(room) !== round || round.stage !== 'drawing') return;
    if (finishRound(room, false, null, 'timeout')) { touch(room); broadcastState(room); }
  }, Math.max(0, round.endsAt - Date.now()) + 30);
  if (room.timer.unref) room.timer.unref();
}
function beginRound(room) {
  const word = WORD_MAP[room.wordPlan[room.roundIndex]];
  const now = Date.now();
  const round = {
    wordId: word.id, word: word.word, category: word.category, categoryLabel: word.categoryLabel,
    charCount: word.charCount, hint: word.hint, aliases: word.aliases.slice(),
    drawer: room.roundIndex % 2, stage: 'drawing', solved: false, guesserSeat: null, endReason: null,
    strokes: [], startedAt: now, endsAt: now + ROUND_MS
  };
  room.rounds.push(round);
  room.players.forEach((p) => { p.ready = false; });
  scheduleRoundTimer(room, round);
}
function startNewGame(room) {
  clearRoundTimer(room);
  room.gameNumber += 1;
  room.phase = 'playing';
  room.roundIndex = 0;
  room.rounds = [];
  room.result = null;
  room.finishedAt = 0;
  room.rematch = [false, false];
  room.players.forEach((p) => { p.ready = false; });
  room.wordPlan = pickWordPlan(room);
  beginRound(room);
}
function finishRound(room, solved, guesserSeat, reason) {
  const round = currentRound(room);
  if (!round || round.stage !== 'drawing') return false;
  clearRoundTimer(room);
  round.stage = 'reveal';
  round.solved = !!solved;
  round.guesserSeat = solved ? guesserSeat : null;
  round.endReason = reason;
  round.endedAt = Date.now();
  room.players.forEach((p) => { p.ready = false; });
  return true;
}
function finishGame(room) {
  clearRoundTimer(room);
  const history = room.rounds.map((round) => ({
    word: round.word, category: round.category, categoryLabel: round.categoryLabel, charCount: round.charCount,
    hint: round.hint, drawerSeat: round.drawer, solved: !!round.solved, guesserSeat: round.guesserSeat,
    endReason: round.endReason, strokes: copyStrokes(round.strokes)
  }));
  const total = history.length;
  const hits = history.filter((h) => h.solved).length;
  room.result = { hits, total, score: Math.round(hits / total * 100), history, finishedAt: Date.now() };
  room.phase = 'finished';
  room.finishedAt = room.result.finishedAt;
  room.players.forEach((p) => { p.ready = false; });
  room.rematch = [false, false];
}

/* 个性化快照：画手猜词阶段，猜画人的快照里绝不包含答案或近似词 */
function snapshotFor(room, seat) {
  const snapshot = {
    roomCode: room.code, version: room.version, phase: room.phase, youSeat: seat,
    gameNumber: room.gameNumber, roundIndex: room.phase === 'playing' ? room.roundIndex : 0,
    totalRounds: ROUNDS_PER_GAME, roundSeconds: ROUND_SECONDS, serverNow: Date.now(),
    players: room.players.map((p) => ({ name: p.name, online: isOnline(p), ready: !!p.ready })),
    rematch: [!!(room.rematch && room.rematch[0]), !!(room.rematch && room.rematch[1])],
    round: null, result: null
  };
  if (room.phase === 'playing') {
    const round = currentRound(room);
    if (round) {
      const revealed = round.stage === 'reveal';
      const isDrawer = seat === round.drawer;
      snapshot.round = {
        number: room.roundIndex + 1, totalRounds: ROUNDS_PER_GAME, roundIndex: room.roundIndex,
        stage: round.stage, drawerSeat: round.drawer, role: isDrawer ? 'drawer' : 'guesser',
        category: round.category, categoryLabel: round.categoryLabel, charCount: round.charCount, hint: round.hint,
        word: (revealed || isDrawer) ? round.word : null,
        endsAt: revealed ? null : round.endsAt, serverNow: Date.now(),
        strokes: round.strokes,
        ready: [!!(room.players[0] && room.players[0].ready), !!(room.players[1] && room.players[1].ready)],
        solved: revealed ? !!round.solved : null,
        guesserSeat: revealed ? round.guesserSeat : null,
        endReason: revealed ? round.endReason : null
      };
    }
  }
  if (room.phase === 'finished' && room.result) snapshot.result = room.result;
  return snapshot;
}

/* ---------- HTTP / SSE ---------- */
function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, Object.assign({}, BASE_HEADERS, {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body)
  }));
  res.end(body);
}
function sendError(res, status, code, message) { sendJson(res, status, { ok: false, error: code, message: message || code }); }
function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0; let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) { settled = true; reject(new HttpError(413, 'BODY_TOO_LARGE', '请求内容太大了')); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return; settled = true;
      if (!chunks.length) { resolve({}); return; }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not object');
        resolve(parsed);
      } catch (e) { reject(new HttpError(400, 'BAD_JSON', '请求格式不正确')); }
    });
    req.on('error', (error) => { if (!settled) { settled = true; reject(error); } });
  });
}
function getRoomOrThrow(code) {
  const room = rooms.get(String(code || '').toUpperCase());
  if (!room) throw new HttpError(404, 'ROOM_NOT_FOUND', '房间不存在或已经过期了');
  return room;
}
function readAuth(room, token) {
  const auth = playerByToken(room, token);
  if (!auth) throw new HttpError(403, 'BAD_TOKEN', '房间身份已失效，请重新加入');
  auth.player.lastSeen = Date.now();
  return auth;
}
function writeEventToPlayer(player, event, payload) {
  if (!player || !player.streams.size) return false;
  const message = 'event: ' + event + '\ndata: ' + JSON.stringify(payload) + '\n\n';
  let any = false;
  for (const stream of Array.from(player.streams)) {
    try { stream.write(message); any = true; } catch (e) { player.streams.delete(stream); }
  }
  return any;
}
function broadcastState(room) {
  for (let seat = 0; seat < room.players.length; seat++) {
    writeEventToPlayer(room.players[seat], 'state', snapshotFor(room, seat));
  }
}
function sendDrawToOther(room, fromSeat, payload) {
  const target = room.players[1 - fromSeat];
  if (target) writeEventToPlayer(target, 'draw', payload);
}
function sendWrongGuess(room, payload) {
  room.players.forEach((p) => writeEventToPlayer(p, 'wrongGuess', payload));
}
function openEventStream(req, res, room, auth) {
  const player = auth.player;
  res.writeHead(200, Object.assign({}, BASE_HEADERS, {
    'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive', 'X-Accel-Buffering': 'no'
  }));
  res.write('retry: 2000\n\n');
  player.lastSeen = Date.now();
  player.streams.add(res);
  touch(room);
  broadcastState(room);
  const heartbeat = setInterval(() => { try { res.write(': ping\n\n'); } catch (e) { /* close 事件清理 */ } }, 15000);
  if (heartbeat.unref) heartbeat.unref();
  let cleaned = false;
  function cleanup() {
    if (cleaned) return; cleaned = true;
    clearInterval(heartbeat);
    const removed = player.streams.delete(res);
    if (removed && rooms.get(room.code) === room) {
      if (player.streams.size === 0) player.lastSeen = 0;
      touch(room);
      broadcastState(room);
    }
  }
  res.on('error', cleanup);
  res.on('close', cleanup);
}

/* ---------- 画画与猜词动作 ---------- */
function applyDraw(room, auth, body) {
  if (room.phase !== 'playing') throw new HttpError(409, 'BAD_STATE', '现在不能画画');
  if (Number(body.roundIndex) !== room.roundIndex) throw new HttpError(409, 'STALE_ROUND', '这一轮已经翻篇啦');
  const round = currentRound(room);
  if (!round || round.stage !== 'drawing') throw new HttpError(409, 'BAD_STATE', '这一轮已经结束了');
  if (auth.seat !== round.drawer) throw new HttpError(409, 'NOT_DRAWER', '这一轮只有画手可以动笔');
  const type = body.type;
  if (type === 'drawBegin') {
    if (round.strokes.length >= MAX_STROKES) throw new HttpError(409, 'BOARD_FULL', '画板已经画满啦，进入下一轮吧');
    const source = body.stroke || {};
    const id = String(source.id || '');
    if (!/^[A-Za-z0-9_-]{1,24}$/.test(id)) throw new HttpError(400, 'BAD_STROKE', '笔迹格式不正确');
    if (round.strokes.some((s) => s.id === id)) return;
    const color = source.color; const size = Number(source.size);
    if (PALETTE.indexOf(color) < 0 || SIZES.indexOf(size) < 0) throw new HttpError(400, 'BAD_STROKE', '画笔参数不正确');
    const point = clampPoint(source.points && source.points[0]);
    if (!point) throw new HttpError(400, 'BAD_STROKE', '笔迹格式不正确');
    if (totalPoints(round) >= MAX_POINTS) throw new HttpError(409, 'BOARD_FULL', '画板已经画满啦，进入下一轮吧');
    const stroke = { id, color, size, points: [point] };
    round.strokes.push(stroke);
    sendDrawToOther(room, auth.seat, { op: 'begin', stroke: { id, color, size, points: [point] } });
    return;
  }
  if (type === 'drawAppend') {
    const id = String(body.id || '');
    const stroke = round.strokes.find((s) => s.id === id);
    if (!stroke) return;
    const input = Array.isArray(body.points) ? body.points.slice(0, MAX_POINTS_PER_APPEND) : [];
    const accepted = []; let pts = totalPoints(round);
    for (const raw of input) {
      const p = clampPoint(raw);
      if (!p) continue;
      if (pts >= MAX_POINTS) break;
      stroke.points.push(p); accepted.push(p); pts++;
    }
    if (accepted.length) sendDrawToOther(room, auth.seat, { op: 'append', id, points: accepted });
    return;
  }
  if (type === 'drawEnd') {
    const id = String(body.id || '');
    if (round.strokes.some((s) => s.id === id)) sendDrawToOther(room, auth.seat, { op: 'end', id });
    return;
  }
  throw new HttpError(400, 'BAD_ACTION', '不支持的画笔操作');
}

function applyAction(room, auth, body) {
  const player = auth.player; const seat = auth.seat;
  const other = room.players[1 - seat] || null;
  const type = body.type;
  let changed = false;
  if (type === 'ready') {
    if (body.value !== undefined && typeof body.value !== 'boolean') throw new HttpError(400, 'BAD_REQUEST', '参数不正确');
    const desired = body.value === undefined ? true : body.value;
    if (room.phase === 'lobby') {
      if (room.players.length < 2) throw new HttpError(409, 'NOT_ENOUGH_PLAYERS', '等 TA 加入房间后再准备');
      if (player.ready !== desired) { player.ready = desired; changed = true; }
      if (changed && room.players.length === 2 && room.players.every((p) => p.ready)) startNewGame(room);
    } else if (room.phase === 'playing') {
      const round = currentRound(room);
      if (!round || round.stage !== 'reveal') throw new HttpError(409, 'BAD_STATE', '这一轮还没结束呢');
      if (desired === false) {
        if (player.ready && other && !other.ready) { player.ready = false; changed = true; }
        else throw new HttpError(409, 'BAD_STATE', '现在不能取消准备好了');
      } else if (!player.ready) {
        player.ready = true; changed = true;
        if (room.players.length === 2 && room.players.every((p) => p.ready)) {
          if (room.roundIndex >= room.wordPlan.length - 1) finishGame(room);
          else { room.roundIndex += 1; beginRound(room); }
        }
      }
    } else throw new HttpError(409, 'BAD_STATE', '当前阶段不能这样做');
  } else if (type === 'guess') {
    if (room.phase !== 'playing') throw new HttpError(409, 'BAD_STATE', '现在还不能猜词');
    if (Number(body.roundIndex) !== room.roundIndex) throw new HttpError(409, 'STALE_ROUND', '这一轮已经翻篇啦');
    const round = currentRound(room);
    if (!round || round.stage !== 'drawing') throw new HttpError(409, 'BAD_STATE', '这一轮已经结束了');
    if (seat === round.drawer) throw new HttpError(409, 'DRAWER_CANNOT_GUESS', '画手不能猜自己的词哦');
    const raw = String(body.text == null ? '' : body.text).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
    const guess = Array.from(raw).slice(0, 16).join('');
    if (!guess) throw new HttpError(400, 'EMPTY_GUESS', '先写下你的答案吧');
    const norm = normalizeAnswer(guess);
    const correct = norm && (norm === normalizeAnswer(round.word) || round.aliases.some((a) => normalizeAnswer(a) === norm));
    if (correct) {
      finishRound(room, true, seat, 'correct');
      changed = true;
      touch(room); broadcastState(room);
      return { correct: true };
    }
    sendWrongGuess(room, { roundIndex: room.roundIndex, text: guess, fromName: player.name, seat });
    return { withState: false, correct: false, text: guess };
  } else if (type === 'giveUp') {
    if (room.phase !== 'playing') throw new HttpError(409, 'BAD_STATE', '现在不能跳过');
    const round = currentRound(room);
    if (!round) throw new HttpError(409, 'BAD_STATE', '现在没有正在进行的回合');
    if (round.stage === 'drawing') {
      if (finishRound(room, false, null, 'giveup')) changed = true;
    }
  } else if (type === 'timeUp') {
    if (room.phase === 'playing') {
      const round = currentRound(room);
      if (round && round.stage === 'drawing') {
        if (Date.now() < round.endsAt - 80) throw new HttpError(409, 'TOO_EARLY', '时间还没到呢');
        if (finishRound(room, false, null, 'timeout')) changed = true;
      }
    }
  } else if (type === 'drawUndo') {
    if (room.phase !== 'playing') throw new HttpError(409, 'BAD_STATE', '现在不能撤销');
    const round = currentRound(room);
    if (!round || round.stage !== 'drawing') throw new HttpError(409, 'BAD_STATE', '这一轮已经结束了');
    if (seat !== round.drawer) throw new HttpError(409, 'NOT_DRAWER', '只有画手可以撤销哦');
    if (round.strokes.length) { round.strokes.pop(); changed = true; }
  } else if (type === 'drawClear') {
    if (room.phase !== 'playing') throw new HttpError(409, 'BAD_STATE', '现在不能清空画板');
    const round = currentRound(room);
    if (!round || round.stage !== 'drawing') throw new HttpError(409, 'BAD_STATE', '这一轮已经结束了');
    if (seat !== round.drawer) throw new HttpError(409, 'NOT_DRAWER', '只有画手可以清空画板');
    if (round.strokes.length) { round.strokes.length = 0; changed = true; }
  } else if (type === 'rematch') {
    if (room.phase !== 'finished') throw new HttpError(409, 'BAD_STATE', '这一局还没结束呢');
    if (!room.rematch[seat]) { room.rematch[seat] = true; changed = true; }
    if (room.rematch[0] && room.rematch[1]) { startNewGame(room); changed = true; }
  } else if (type === 'drawBegin' || type === 'drawAppend' || type === 'drawEnd') {
    throw new HttpError(400, 'BAD_ACTION', '画笔操作路径不正确');
  } else {
    throw new HttpError(400, 'BAD_ACTION', '不支持的操作');
  }
  if (changed) { touch(room); broadcastState(room); }
  return {};
}

/* ---------- 静态与路由 ---------- */
function serveStatic(req, res, pathname) {
  let relative = null;
  if (pathname === '/' || pathname === '/index.html') relative = 'index.html';
  else if (pathname === '/styles.css') relative = 'styles.css';
  else if (pathname === '/draw.css') relative = 'draw.css';
  else if (pathname === '/app.js') relative = 'app.js';
  else if (pathname === '/words.js') relative = 'words.js';
  else if (pathname === '/favicon.svg') relative = 'favicon.svg';
  if (!relative) { res.writeHead(404, Object.assign({}, BASE_HEADERS, { 'Content-Type': 'text/plain; charset=utf-8' })); res.end('Not found'); return; }
  const file = path.join(PUBLIC_DIR, relative);
  fs.readFile(file, (err, buffer) => {
    if (err) { res.writeHead(404, Object.assign({}, BASE_HEADERS, { 'Content-Type': 'text/plain; charset=utf-8' })); res.end('Not found'); return; }
    res.writeHead(200, Object.assign({}, BASE_HEADERS, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'Content-Length': buffer.length
    }));
    if (req.method === 'HEAD') res.end(); else res.end(buffer);
  });
}

async function handleRequest(req, res) {
  const url = new URL(req.url || '/', 'http://localhost');
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch (e) { sendError(res, 400, 'BAD_PATH', '路径不正确'); return; }
  if (pathname === '/healthz') {
    if (req.method !== 'GET' && req.method !== 'HEAD') { sendError(res, 405, 'METHOD_NOT_ALLOWED'); return; }
    sendJson(res, 200, { ok: true, rooms: rooms.size, uptime: Math.round(process.uptime()), roundSeconds: ROUND_SECONDS, words: DATA.WORDS.length });
    return;
  }
  if (pathname === '/api' || pathname.startsWith('/api/')) {
    const parts = pathname.split('/').filter(Boolean);
    if (parts[0] !== 'api' || parts[1] !== 'rooms' || parts.length < 2) { sendError(res, 404, 'NOT_FOUND'); return; }
    if (parts.length === 2) {
      if (req.method !== 'POST') { sendError(res, 405, 'METHOD_NOT_ALLOWED'); return; }
      const body = await readJson(req);
      const name = normalizeName(body.name);
      if (!name) throw new HttpError(400, 'INVALID_NAME', '先告诉我怎么称呼你吧');
      const room = createRoom(name);
      sendJson(res, 201, { ok: true, roomCode: room.code, seat: 0, token: room.players[0].token, state: snapshotFor(room, 0) });
      return;
    }
    if (parts.length !== 4) { sendError(res, 404, 'NOT_FOUND'); return; }
    const code = parts[2].toUpperCase(); const action = parts[3];
    if (action === 'public' && req.method === 'GET') {
      const room = getRoomOrThrow(code);
      sendJson(res, 200, { ok: true, room: { code: room.code, hostName: room.players[0] ? room.players[0].name : '', phase: room.phase, joined: room.players.length, capacity: 2, roundSeconds: ROUND_SECONDS, totalRounds: ROUNDS_PER_GAME } });
      return;
    }
    if (action === 'join' && req.method === 'POST') {
      const room = getRoomOrThrow(code); const body = await readJson(req); const name = normalizeName(body.name);
      if (!name) throw new HttpError(400, 'INVALID_NAME', '先告诉我怎么称呼你吧');
      if (room.phase !== 'lobby') throw new HttpError(409, 'ROOM_STARTED', '这个房间已经开始了，自己开一局吧');
      if (room.players.length >= 2) throw new HttpError(409, 'ROOM_FULL', '这个房间已经坐满啦');
      if (room.players.some((p) => p.name === name)) throw new HttpError(409, 'NAME_TAKEN', '这个称呼已经有人用了，换一个吧');
      room.players.push({ name, token: makeToken(), lastSeen: Date.now(), streams: new Set(), ready: false });
      touch(room); broadcastState(room);
      sendJson(res, 200, { ok: true, roomCode: room.code, seat: 1, token: room.players[1].token, state: snapshotFor(room, 1) });
      return;
    }
    if (action === 'state' && req.method === 'GET') {
      const room = getRoomOrThrow(code); const auth = readAuth(room, url.searchParams.get('token') || '');
      sendJson(res, 200, { ok: true, state: snapshotFor(room, auth.seat) });
      return;
    }
    if (action === 'stream' && req.method === 'GET') {
      const room = getRoomOrThrow(code); const auth = readAuth(room, url.searchParams.get('token') || '');
      openEventStream(req, res, room, auth);
      return;
    }
    if (action === 'action' && req.method === 'POST') {
      const room = getRoomOrThrow(code); const body = await readJson(req); const auth = readAuth(room, body.token || '');
      const type = String(body.type || '');
      if (type === 'drawBegin' || type === 'drawAppend' || type === 'drawEnd') {
        applyDraw(room, auth, body);
        sendJson(res, 200, { ok: true });
        return;
      }
      const result = applyAction(room, auth, body);
      const payload = Object.assign({ ok: true }, result);
      const sendState = result.withState !== false;
      delete payload.withState;
      if (sendState) payload.state = snapshotFor(room, auth.seat);
      sendJson(res, 200, payload);
      return;
    }
    sendError(res, 404, 'NOT_FOUND');
    return;
  }
  if (req.method === 'GET' || req.method === 'HEAD') { serveStatic(req, res, pathname); return; }
  res.writeHead(405, Object.assign({}, BASE_HEADERS, { 'Content-Type': 'text/plain; charset=utf-8' })); res.end('Method not allowed');
}

function cleanupRooms() {
  const now = Date.now();
  for (const [code, room] of rooms) {
    const stale = now - room.updatedAt > ROOM_TTL_MS;
    const abandoned = room.phase === 'lobby' && room.players.every((p) => p.streams.size === 0) && now - room.updatedAt > 20 * 60 * 1000;
    if (stale || abandoned) {
      clearRoundTimer(room);
      for (const player of room.players) {
        for (const stream of Array.from(player.streams)) { try { stream.end(); } catch (e) { /* ignore */ } }
        player.streams.clear();
      }
      rooms.delete(code);
    }
  }
}

function createServer() {
  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((error) => {
      if (res.headersSent) { try { res.end(); } catch (e) { /* ignore */ } return; }
      if (error instanceof HttpError) { sendError(res, error.status, error.code, error.message); return; }
      console.error('[huatongpin] unhandled error:', error);
      sendError(res, 500, 'INTERNAL_ERROR', '服务器开小差了，请稍后再试');
    });
  });
  const cleaner = setInterval(cleanupRooms, 10 * 60 * 1000);
  if (cleaner.unref) cleaner.unref();
  server.on('close', () => clearInterval(cleaner));
  return server;
}

if (require.main === module) {
  const rawPort = process.env.PORT === undefined ? '8790' : String(process.env.PORT);
  const port = Number(rawPort);
  const host = process.env.HOST || '0.0.0.0';
  const server = createServer();
  server.listen(Number.isFinite(port) ? port : 8790, host, () => {
    const address = server.address();
    console.log('[huatongpin] 画同频已启动: http://' + (host === '0.0.0.0' ? 'localhost' : host) + ':' + address.port + ' | ' + ROUND_SECONDS + 's × ' + ROUNDS_PER_GAME + '轮 | ' + DATA.WORDS.length + '个词');
  });
  let closing = false;
  function shutdown() {
    if (closing) return; closing = true;
    for (const room of rooms.values()) {
      clearRoundTimer(room);
      for (const player of room.players) {
        for (const stream of Array.from(player.streams)) { try { stream.end(); } catch (e) { /* ignore */ } }
      }
    }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  }
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

module.exports = { createServer, rooms, cleanupRooms, ROUND_SECONDS };
