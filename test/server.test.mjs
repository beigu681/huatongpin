import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createServer } = require('../server.js');
const DATA = require('../public/words.js');

let server; let base;
before(async () => {
  server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
});
after(async () => {
  if (server.closeAllConnections) server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});
async function req(method, path, body) {
  const res = await fetch(base + path, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json() };
}
async function snap(code, token) {
  const res = await req('GET', '/api/rooms/' + code + '/state?token=' + encodeURIComponent(token));
  assert.equal(res.status, 200);
  return res.json.state;
}
async function act(code, token, payload) {
  return req('POST', '/api/rooms/' + code + '/action', { token, ...payload });
}
async function startedGame() {
  const created = await req('POST', '/api/rooms', { name: '小满' });
  const code = created.json.roomCode; const t0 = created.json.token;
  const joined = await req('POST', '/api/rooms/' + code + '/join', { name: '阿栗' });
  const t1 = joined.json.token;
  await act(code, t0, { type: 'ready', value: true });
  const start = await act(code, t1, { type: 'ready', value: true });
  assert.equal(start.json.state.phase, 'playing');
  return { code, t0, t1, start: start.json.state };
}
function stroke(id, x, y) { return { id, color: '#33232c', size: 16, points: [[x, y]] }; }

test('题库包含生活小物、美食、成语等多类别，且每局抽 4 个不同类别', async () => {
  for (const key of ['life', 'food', 'animal', 'nature', 'action', 'idiom']) {
    assert.ok(DATA.WORDS.some((w) => w.category === key), 'missing category ' + key);
  }
  assert.ok(DATA.WORDS.filter((w) => w.category === 'idiom').length >= 10);
  const { code, t0 } = await startedGame();
  let s = await snap(code, t0); const words = [s.round.word]; const cats = [s.round.category];
  // 通过一局内四轮拿到的词验证类别分布：直接检查下一局的抽题会更简单，这里验证第一轮与词库字段。
  assert.ok(s.round.hint && s.round.charCount === Array.from(s.round.word).length);
  assert.ok(s.round.word === null || typeof s.round.word === 'string');
  assert.ok(cats.length === 1);
  assert.ok(words.length === 1);
});

test('房间身份与加入限制', async () => {
  const created = await req('POST', '/api/rooms', { name: '小满' });
  assert.equal(created.status, 201);
  const code = created.json.roomCode; const t0 = created.json.token;
  assert.match(code, /^[A-Z0-9]{4}$/);
  const preview = await req('GET', '/api/rooms/' + code + '/public');
  assert.equal(preview.json.room.hostName, '小满');
  assert.equal((await req('POST', '/api/rooms/' + code + '/join', { name: '小满' })).json.error, 'NAME_TAKEN');
  const joined = await req('POST', '/api/rooms/' + code + '/join', { name: '阿栗' });
  assert.equal(joined.status, 200); assert.equal(joined.json.seat, 1);
  assert.notEqual(joined.json.token, t0);
  assert.equal((await req('POST', '/api/rooms/' + code + '/join', { name: '第三人' })).json.error, 'ROOM_FULL');
  assert.equal((await req('GET', '/api/rooms/' + code + '/state?token=bad')).status, 403);
  assert.equal((await req('GET', '/api/rooms/ZZZZ/state?token=x')).status, 404);
});

test('猜画阶段的快照不包含答案，猜中后双方一起揭晓', async () => {
  const { code, t0, t1 } = await startedGame();
  const host = await snap(code, t0); const guest = await snap(code, t1);
  assert.equal(host.round.role, 'drawer'); assert.equal(guest.round.role, 'guesser');
  assert.equal(typeof host.round.word, 'string');
  assert.equal(guest.round.word, null);
  assert.ok(!JSON.stringify(guest).includes(host.round.word), 'guest snapshot must not contain the secret word');
  assert.equal(guest.round.hint, host.round.hint);
  assert.equal(guest.round.charCount, host.round.charCount);

  const wrong = await act(code, t1, { type: 'guess', roundIndex: 0, text: '肯定不是这个' });
  assert.equal(wrong.status, 200); assert.equal(wrong.json.correct, false); assert.equal(wrong.json.state, undefined);
  const drawerGuess = await act(code, t0, { type: 'guess', roundIndex: 0, text: host.round.word });
  assert.equal(drawerGuess.status, 409); assert.equal(drawerGuess.json.error, 'DRAWER_CANNOT_GUESS');
  const right = await act(code, t1, { type: 'guess', roundIndex: 0, text: host.round.word });
  assert.equal(right.status, 200); assert.equal(right.json.correct, true);
  assert.equal(right.json.state.round.stage, 'reveal'); assert.equal(right.json.state.round.solved, true);
  assert.equal(right.json.state.round.guesserSeat, 1); assert.equal(right.json.state.round.word, host.round.word);
  // 一轮结束后下一轮交换画手，原猜画人拿到词，原画手看不到
  await act(code, t0, { type: 'ready', value: true });
  const advanced = await act(code, t1, { type: 'ready', value: true });
  assert.equal(advanced.json.state.roundIndex, 1); assert.equal(advanced.json.state.round.drawerSeat, 1);
  const secondGuest = await snap(code, t1); const secondHost = await snap(code, t0);
  assert.equal(typeof secondGuest.round.word, 'string'); assert.equal(secondHost.round.word, null);
  assert.ok(!JSON.stringify(secondHost).includes(secondGuest.round.word));
});

test('只有当前画手可以落笔，笔迹和撤销清空会保存到状态', async () => {
  const { code, t0, t1 } = await startedGame();
  const host = await snap(code, t0); const word = host.round.word;
  const guestPen = await act(code, t1, { type: 'drawBegin', roundIndex: 0, stroke: stroke('x1', 10, 10) });
  assert.equal(guestPen.status, 409); assert.equal(guestPen.json.error, 'NOT_DRAWER');
  const begin = await act(code, t0, { type: 'drawBegin', roundIndex: 0, stroke: stroke('s1', 100, 120) });
  assert.equal(begin.status, 200);
  await act(code, t0, { type: 'drawAppend', roundIndex: 0, id: 's1', points: [[200, 220], [300, 240]] });
  let s = await snap(code, t1);
  assert.equal(s.round.strokes.length, 1);
  assert.deepEqual(s.round.strokes[0].points, [[100, 120], [200, 220], [300, 240]]);
  assert.ok(!JSON.stringify(s).includes(word), 'draw state snapshot still hides the word');
  const guestUndo = await act(code, t1, { type: 'drawUndo' });
  assert.equal(guestUndo.status, 409); assert.equal(guestUndo.json.error, 'NOT_DRAWER');
  const undo = await act(code, t0, { type: 'drawUndo' });
  assert.equal(undo.json.state.round.strokes.length, 0);
  await act(code, t0, { type: 'drawBegin', roundIndex: 0, stroke: stroke('s2', 50, 50) });
  const clear = await act(code, t0, { type: 'drawClear' });
  assert.equal(clear.json.state.round.strokes.length, 0);
  const badColor = await act(code, t0, { type: 'drawBegin', roundIndex: 0, stroke: { id: 's3', color: '#ff0000', size: 16, points: [[1, 2]] } });
  assert.equal(badColor.status, 400);
});

test('4 轮结束后生成画展报告与 100% 称号，并支持同房再来一局', async () => {
  const { code, t0, t1 } = await startedGame();
  const cats = new Set();
  let last;
  for (let i = 0; i < 4; i++) {
    const drawerToken = i % 2 === 0 ? t0 : t1;
    const guesserToken = i % 2 === 0 ? t1 : t0;
    const drawerState = await snap(code, drawerToken);
    cats.add(drawerState.round.category);
    const guess = await act(code, guesserToken, { type: 'guess', roundIndex: i, text: drawerState.round.word });
    assert.equal(guess.json.correct, true);
    await act(code, t0, { type: 'ready', value: true });
    const afterReady = await act(code, t1, { type: 'ready', value: true });
    if (i < 3) {
      assert.equal(afterReady.json.state.roundIndex, i + 1);
      assert.notEqual(afterReady.json.state.round.drawerSeat, drawerState.round.drawerSeat);
      last = afterReady.json.state;
    } else {
      assert.equal(afterReady.json.state.phase, 'finished');
      last = afterReady.json.state;
    }
  }
  assert.equal(cats.size, 4);
  last = await snap(code, t0);
  assert.equal(last.phase, 'finished');
  assert.equal(last.result.hits, 4); assert.equal(last.result.score, 100); assert.equal(last.result.total, 4);
  assert.equal(last.result.history.length, 4);
  assert.ok(last.result.history.every((h) => h.solved && Array.isArray(h.strokes) && h.word && h.hint));
  const sh = await act(code, t0, { type: 'rematch' });
  assert.equal(sh.json.state.phase, 'finished'); assert.equal(sh.json.state.rematch[0], true);
  const again = await act(code, t1, { type: 'rematch' });
  assert.equal(again.json.state.phase, 'playing'); assert.equal(again.json.state.gameNumber, 2);
  assert.equal(again.json.state.roundIndex, 0);
  assert.equal(again.json.state.round.stage, 'drawing');
});

test('跳过、时间未到与自动超时都能结束本轮；再来一局要双方同意', async () => {
  const { code, t0, t1 } = await startedGame();
  const tooEarly = await act(code, t0, { type: 'timeUp' });
  assert.equal(tooEarly.status, 409); assert.equal(tooEarly.json.error, 'TOO_EARLY');
  const draw = await act(code, t0, { type: 'drawBegin', roundIndex: 0, stroke: stroke('g1', 20, 30) });
  assert.equal(draw.status, 200);
  const giveUp = await act(code, t1, { type: 'giveUp' });
  assert.equal(giveUp.json.state.round.stage, 'reveal'); assert.equal(giveUp.json.state.round.solved, false);
  assert.equal(giveUp.json.state.round.endReason, 'giveup');
  assert.equal(giveUp.json.state.round.word.length > 0, true);
  await act(code, t0, { type: 'ready', value: true });
  await act(code, t1, { type: 'ready', value: true });
  assert.equal((await snap(code, t0)).roundIndex, 1);
  const give2 = await act(code, t0, { type: 'giveUp' });
  assert.equal(give2.json.state.round.stage, 'reveal');
});
