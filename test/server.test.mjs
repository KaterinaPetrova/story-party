import test from 'node:test';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { gameServer, requestLimits } from '../server.mjs';

const settings = { questions: [{ title: 'Музыка', prompt: 'Песня года?' }] };
const submission = (code, name, answers) => ({
  code, name, answers, submissionId: randomBytes(32).toString('hex'),
});

test('Ограничения по адресам не прерывают игры, уже открытые через тот же прокси', t => {
  let time = 60_000;
  t.mock.method(Date, 'now', () => time);
  const limit = requestLimits(true);
  const local = requestLimits(false);
  const missing = () => { throw Object.assign(new Error('Нет комнаты'), { status: 404 }); };
  const opened = () => ({ code: 'ABCDE' });
  const create = () => ({ code: 'NEWQR' });
  limit('proxy', '/api/state', 'ABCDE', opened);
  time += 60_000;
  for (let i = 0; i < 60; i++) {
    assert.throws(() => limit('proxy', '/api/form', 'XXXXX', missing), { status: 404 });
    assert.throws(() => local('home', '/api/form', 'XXXXX', missing), { status: 404 });
    limit('proxy', '/api/create', '', create);
  }
  assert.throws(() => limit('proxy', '/api/form', 'XXXXX', missing), { status: 429 });
  assert.throws(() => limit('proxy', '/api/create', '', create), { status: 429 });
  assert.throws(() => local('home', '/api/form', 'XXXXX', missing), { status: 404 });
  assert.throws(() => limit('other', '/api/form', 'XXXXX', missing), { status: 404 });
  assert.deepEqual(limit('proxy', '/api/state', 'ABCDE', opened), opened());
  assert.deepEqual(limit('proxy', '/api/action', 'NEWQR', create), create());
  time += 60_000;
  assert.throws(() => limit('proxy', '/api/form', 'XXXXX', missing), { status: 404 });
  assert.deepEqual(limit('proxy', '/api/create', '', create), create());
});

async function start(t, publicUrl = '', wifiAddress = () => '127.0.0.1', dataDir = ':memory:', photoLimitMB) {
  const server = gameServer({ dataDir, publicUrl, wifiAddress, photoLimitMB });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const close = () => server.listening ? new Promise(resolve => server.close(resolve)) : undefined;
  t.after(close);
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = async (path, body, status = 200, origin = publicUrl || base) => {
    const response = await fetch(base + '/api/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', origin },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, status, data.error || path);
    if (data.round?.voteEndsAt) {
      const time = Number(response.headers.get('X-Server-Time'));
      assert.ok(time > 0 && data.round.voteEndsAt - time <= 300_000);
    }
    if (status !== 200) assert.ok(data.error);
    return data;
  };
  return { post, base, close };
}

test('Локальный ведущий открывает телефоны только для своей комнаты. Игроки не могут включить Wi-Fi и управлять игрой', async t => {
  const { post, base } = await start(t);
  const admin = await post('create', settings);
  const { code } = admin;
  const other = await post('create', settings);
  const demo = await post('create', { demo: true, questions: Array(6).fill(settings.questions[0]) });
  const enable = credentials => ({ ...credentials, enabled: true });
  assert.equal((await post('state', admin)).wifi, false);
  await post('wifi', enable({ code }), 403);
  await post('wifi', enable(demo), 403);
  await post('wifi', enable(admin), 403, 'https://other.example');
  await post('wifi', enable(admin));
  const shared = await post('state', admin);
  assert.equal(shared.wifi, true);
  const phone = new URL(shared.joinUrl).origin;
  assert.notEqual(phone, base);
  assert.equal(shared.joinUrl, phone + '/room/' + code);
  assert.match(await (await fetch(shared.joinUrl)).text(), /<body data-guest>/);
  const mobile = async (path, body, status = 200) => {
    const response = await fetch(phone + '/api/' + path, {
      method:'POST', headers:{ 'Content-Type':'application/json', origin:phone }, body:JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, result.error || path);
    return result;
  };
  await mobile('create', settings, 403);
  await mobile('state', { code: other.code }, 403);
  await mobile('join', { code: other.code, name: 'Ира' }, 403);
  await mobile('form', { code: other.code }, 403);
  await mobile('submit', submission(other.code, 'Ира', ['Море']), 403);
  await mobile('wifi', enable(admin), 403);
  await mobile('state', admin, 403);
  const player = await mobile('join', { code, name: 'Гость' });
  assert.equal((await mobile('state', player)).role, 'player');
  await post('wifi', enable(player), 403);
  await mobile('action', { ...player, type:'start' }, 403);
  await mobile('action', { ...player, type:'answers', answers:['Вечер'], ready:true });
  assert.equal((await post('state', admin)).players[0].ready, true);
  const info = await mobile('form', { code });
  assert.deepEqual(info, { code, ...settings, storiesPerPlayer: 1, phase: 'lobby', full: false });
  const form = submission(code, 'Ира', ['Вальс']);
  const submitted = await mobile('submit', form);
  assert.deepEqual(await mobile('submit', form), submitted);
  assert.equal((await mobile('state', submitted)).me.answers, undefined);
  const transfer = await post('transfer', submitted);
  await mobile('transfer', admin, 403);
  await mobile('redeem', { code: other.code, ...transfer }, 403);
  assert.deepEqual(await mobile('redeem', { code, ...transfer }), submitted);
  await mobile('redeem', { code, ...transfer }, 409);
  await mobile('action', { ...submitted, type:'answers', answers: ['Джаз'], ready:false }, 409);
  await mobile('action', { ...submitted, type:'start' }, 403);
  assert.deepEqual((await post('state', admin)).players.map(p => p.ready), [true, true]);
  await post('wifi', enable(other));
  await post('wifi', { ...admin, enabled:false });
  await mobile('state', player, 403);
  await mobile('form', { code }, 403);
  await mobile('submit', form, 403);
  assert.equal((await post('state', admin)).joinUrl, base + '/room/' + code);
  assert.equal((await mobile('state', { code:other.code })).phase, 'lobby');
  await post('wifi', { ...other, enabled:false });
  await assert.rejects(fetch(shared.joinUrl));
});

test('Если нет домашней сети, комната остаётся локальной и доступной ведущему', async t => {
  const { post } = await start(t, '', () => undefined);
  const admin = await post('create', settings);
  await post('wifi', { ...admin, enabled:true }, 409);
  assert.equal((await post('state', admin)).wifi, false);
});

test('Вход по коду, экран без токена и синхронные запросы игроков', async t => {
  const { post, base } = await start(t);
  const credentials = await post('create', settings);
  const { code } = credentials;
  assert.match(code, /^[A-Z]{5}$/);
  const admin = await post('state', credentials);
  assert.equal(admin.role, 'host');
  assert.equal(admin.turnId, null);
  assert.equal(admin.me, null);
  assert.deepEqual(admin.players, []);
  const users = await Promise.all(['Аня', 'Ира', 'Миша'].map(name =>
    post('join', { code: code.toLowerCase(), name })));
  const host = (type, data = {}, status = 200) =>
    post('action', { ...credentials, type, ...data }, status);
  const screen = () => post('state', { code });
  const action = (user, type, data = {}, status = 200) =>
    post('action', { ...users[user], type, ...data }, status);

  await post('state', { code, token: 'не тот токен' }, 401);
  await post('state', { code: '?????' }, 404);
  await post('action', { code, type: 'start' }, 401);
  await post('join', { code, name: 'Ира' }, 409);
  await action(0, 'start', {}, 403);
  await host('start', {}, 409);
  await host('answers', { answers: ['Нет'], ready: true }, 403);
  await Promise.all(users.map((_, i) => action(i, 'answers', { answers: ['Песня ' + i], ready: true })));
  await action(0, 'answers', { answers: [], ready: false }, 409);
  await action(0, 'answers', { answers: ['Замена'], ready: true }, 409);
  assert.equal((await post('state', users[0])).me.answers, undefined);
  const lobby = await screen();
  assert.equal(lobby.joinUrl, base + '/room/' + code);
  assert.equal(lobby.me, null);
  assert.equal(lobby.role, 'screen');
  assert.equal(lobby.players.length, 3);
  assert.ok(lobby.players.every(p => p.ready));
  assert.ok(!JSON.stringify(lobby).includes('Песня 0'));
  assert.ok(!JSON.stringify(lobby).includes(credentials.token));
  const board = await host('start');
  const cardId = board.cards[0].id;
  const opened = await host('pick', { cardId });
  assert.equal(opened.me, null);
  assert.equal(opened.round.voted, 0);
  await host('vote', { cardId, choice: board.players[0].id }, 403);
  const ballots = await Promise.all(users.map(user => post('state', user)));
  assert.ok(ballots.every(b => b.role === 'player' && b.me));
  const author = ballots.find(s => s.me.isAuthor).me.id;
  assert.equal((await screen()).round.authorId, undefined);
  await Promise.all(ballots.map((_, i) => action(i, 'vote', {
    cardId, choice: author,
  })));
  assert.equal((await screen()).round.voted, 3);
  const simultaneous = await Promise.all([0, 1].map(() => fetch(base + '/api/action', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...credentials, type: 'reveal', cardId }),
  })));
  assert.deepEqual(simultaneous.map(r => r.status).sort(), [200, 409]);
  const result = await screen();
  assert.equal(result.round.authorId, author);
  assert.equal(result.round.prediction, author);
  assert.equal(result.round.predictionAwarded, true);
  assert.equal(result.round.correct.length, 2);
  assert.deepEqual(result.players.map(p => p.score), result.players.map(p => p.id === author ? 0 : 1));
  assert.deepEqual(result.players.map(p => p.predictionScore), [0, 0, 0]);
  assert.deepEqual(result.players.map(p => p.correctGuesses).sort(), [0, 1, 1]);
  await host('next', { cardId });
  assert.equal((await screen()).phase, 'board');
});

test('Для ссылки приглашения используется PUBLIC_URL. Сервер отдаёт только публичные ресурсы', async t => {
  const publicUrl = 'https://party.example';
  const { post, base } = await start(t, publicUrl);
  const session = await post('create', settings);
  const html = await (await fetch(base + '/')).text();
  await post('wifi', { ...session, enabled:true }, 403);
  assert.equal((await post('state', session)).wifi, undefined);
  for (const route of ['room', 'host', 'screen']) {
    const page = await fetch(base + '/' + route + '/' + session.code);
    assert.equal(page.status, 200);
    assert.equal(await page.text(), html);
  }
  assert.equal((await post('state', session)).joinUrl, publicUrl + '/room/' + session.code);
  await post('state', session, 403, 'https://elsewhere.example');
  for (const resource of ['/server.mjs', '/game.mjs', '/facts.mjs', '/photos.mjs', '/party.svg', '/data/rooms.sqlite', '/.gitignore']) {
    assert.equal((await fetch(base + resource)).status, 404);
  }
  const files = readdirSync(new URL('../public/', import.meta.url), { recursive: true, withFileTypes: true });
  for (const file of files.filter(f => f.isFile() && !f.name.startsWith('.') && f.name !== 'party.svg')) {
    const asset = (file.parentPath.endsWith('/fonts') ? '/fonts/' : '/') + file.name;
    const res = await fetch(base + asset, { method: 'HEAD' });
    assert.equal(res.status, 200, asset);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  }
  const json = async body => fetch(base + '/api/form', {
    method: 'POST', headers: { 'Content-Type': 'application/json', origin: publicUrl }, body,
  });
  const response = await json(JSON.stringify({ code: session.code }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal((await json('x'.repeat(65537))).status, 413);
  assert.equal((await json(Buffer.from([0xff]))).status, 400);
});

test('Демо на шесть тем. Бонус на первом ходу виден на общем экране, разгадка только после ответа', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { post } = await start(t);
  const session = await post('create', {
    ...settings, demo: true, questions: Array(6).fill(settings.questions[0]),
  });
  const board = await post('state', session);
  assert.equal(board.cards.length, 24);
  assert.equal(board.me, null);
  assert.equal(board.role, 'host');
  assert.equal(board.players.length, 4);
  const cardId = board.cards.at(-1).id;
  const action = (type, extra, status) => post('action', { ...session, type, cardId, ...extra }, status);
  const screen = () => post('state', { code: session.code });
  const vote = await action('pick');
  assert.ok(vote.round.answer);
  assert.equal(vote.round.voted, 4);
  const pause = await action('reveal');
  assert.equal(pause.phase, 'suspense');
  assert.equal(pause.round.authorId, undefined);
  assert.equal(pause.round.surprise, undefined);
  assert.deepEqual((await screen()).round.mistake, pause.round.mistake);
  await action('next', {}, 409);
  now += 3000;
  const reveal = await screen();
  assert.equal(reveal.phase, 'reveal');
  assert.equal(reveal.round.surprise, true);
  assert.equal(reveal.round.quiz, undefined);
  const bonus = await action('bonus');
  assert.equal(bonus.phase, 'bonus');
  assert.deepEqual(Object.keys(bonus.round.quiz).sort(), ['options', 'question']);
  assert.equal(bonus.round.quiz.options.length, 3);
  assert.deepEqual((await screen()).round, bonus.round);
  await action('guess', { choice: 1 }, 403);
  await action('guess', { choice: null });
  await action('guess', { choice: 0 }, 409);
  const result = await screen();
  assert.equal(result.round.quiz.guess, null);
  assert.ok([0, 1, 2].includes(result.round.quiz.correct));
  assert.ok(result.round.quiz.detail && result.round.quiz.outlet);
  assert.match(result.round.quiz.source, /^https?:\/\//);
  assert.deepEqual(result.players, reveal.players);
  assert.equal((await action('next')).phase, 'board');
});

test('Только ведущий меняет таймер своей комнаты. Новое время применяется со следующей карточки и переживает перезапуск', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const dataDir = mkdtempSync(join(tmpdir(), 'year-stories-timer-'));
  const before = await start(t, '', undefined, dataDir);
  const host = await before.post('create', { ...settings, surprises: false });
  const other = await before.post('create', settings);
  const { code } = host;
  const phones = [];
  for (const name of ['Лена', 'Ира', 'Аня']) {
    phones.push(await before.post('submit', submission(code, name, [name])));
  }
  const change = (who, seconds) => ({ ...who, type: 'setVoteSeconds', seconds });
  assert.equal((await before.post('state', host)).voteSeconds, 45);
  for (const viewer of [{ code }, phones[0]]) {
    assert.ok(!Object.hasOwn(await before.post('state', viewer), 'voteSeconds'));
    await before.post('action', change(viewer, 30), viewer.token ? 403 : 401);
  }
  for (const invalid of [0, -1, 301, 1.5, '60', null, true, undefined]) {
    await before.post('action', change(host, invalid), 400);
  }
  assert.equal((await before.post('state', host)).voteSeconds, 45);
  assert.equal((await before.post('action', change(host, 1))).voteSeconds, 1);
  const board = await before.post('action', { ...host, type: 'start' });
  const cardId = board.cards[0].id;
  const first = await before.post('action', { ...host, type: 'pick', cardId });
  assert.equal(first.round.voteEndsAt, now + 1000);
  const author = board.players.find(p => p.name === first.round.answer);
  const voter = phones.find((_, i) => board.players[i].id !== author.id);
  await before.post('action', { ...voter, type: 'vote', cardId, choice: author.id, bet: true });
  now += 500;
  const changed = await before.post('action', change(host, 300));
  assert.equal(changed.voteSeconds, 300);
  assert.equal(changed.round.voteEndsAt, first.round.voteEndsAt);
  assert.equal(changed.round.voted, 1);
  await before.close();

  const { post } = await start(t, '', undefined, dataDir);
  assert.equal((await post('state', other)).voteSeconds, 45);
  assert.equal((await post('state', host)).voteSeconds, 300);
  assert.equal((await post('state', voter)).round.voteEndsAt, first.round.voteEndsAt);
  now += 500;
  const result = await post('state', voter);
  assert.equal(result.phase, 'reveal');
  assert.equal(result.players.find(p => p.id === result.me.id).score, 2);
  const next = await post('action', { ...host, type: 'next', cardId });
  const secondId = next.cards.find(c => !c.used).id;
  const second = await post('action', { ...host, type: 'pick', cardId: secondId });
  assert.equal(second.round.voteEndsAt, now + 300_000);
  now += 299_999;
  assert.equal((await post('state', { code })).phase, 'vote');
  now++;
  assert.equal((await post('state', host)).phase, 'reveal');
  await post('action', { ...host, type: 'next', cardId: secondId });
  await post('action', { ...host, type: 'finish' });
  await post('action', change(host, 45), 409);
});

test('После перезапуска отсчёт продолжается, а по истечении 45 секунд сервер сам открывает автора и начисляет очки один раз', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const dataDir = mkdtempSync(join(tmpdir(), 'year-stories-vote-'));
  const before = await start(t, '', undefined, dataDir);
  const host = await before.post('create', { ...settings, surprises: false });
  const { code } = host;
  const phones = [];
  for (const name of ['Лена', 'Ира', 'Аня']) {
    phones.push(await before.post('submit', submission(code, name, [name])));
  }
  const board = await before.post('action', { ...host, type: 'start' });
  const cardId = board.cards[0].id;
  const pick = await before.post('action', { ...host, type: 'pick', cardId });
  const deadline = now + 45_000;
  assert.equal(pick.round.voteEndsAt, deadline);
  const author = board.players.find(p => p.name === pick.round.answer);
  const [voter, late] = phones.filter((_, i) => board.players[i].id !== author.id);
  await before.close();

  now = deadline - 1;
  const { post, close } = await start(t, '', undefined, dataDir);
  for (const viewer of [{ code }, host, voter]) {
    const snapshot = await post('state', viewer);
    assert.equal(snapshot.phase, 'vote');
    assert.equal(snapshot.round.voteEndsAt, deadline);
    assert.equal(snapshot.round.authorId, undefined);
  }
  const vote = { type: 'vote', cardId, choice: author.id, bet: true };
  const accepted = await post('action', { ...voter, ...vote });
  assert.equal(accepted.round.voteEndsAt, deadline);

  now = deadline;
  await post('action', { ...late, ...vote }, 409);
  const results = await Promise.all([{ code }, host, voter, late].map(viewer => post('state', viewer)));
  await post('action', { ...late, ...vote }, 409);
  for (const result of results) {
    assert.equal(result.phase, 'reveal');
    assert.equal(result.round.authorId, author.id);
    assert.equal(result.round.voted, 1);
    assert.deepEqual(result.players, results[0].players);
  }
  const scores = results[0].players.map(p => [p.score, p.betsUsed]);
  assert.deepEqual(scores, board.players.map(p => p.id === accepted.me.id ? [2, 1] : [0, 0]));
  await close();

  const db = new DatabaseSync(join(dataDir, 'rooms.sqlite'), { readOnly: true });
  const { payload } = db.prepare('SELECT payload FROM rooms WHERE code = ?').get(code);
  db.close();
  const saved = JSON.parse(payload);
  assert.equal(saved.phase, 'reveal');
  assert.deepEqual(saved.players.map(p => [p.score, p.betsUsed ?? 0]), scores);
});

test('Анкеты на 1, 4 и 10 тем. Один запрос создаёт одного готового игрока. Повтор безопасен', async t => {
  const { post } = await start(t);
  await post('form', { code: '?????' }, 404);
  await post('submit', { code: '?????' }, 404);
  for (const n of [1, 4, 10]) {
    const questions = Array.from({ length: n }, (_, i) => ({ title: 'Тема ' + i, prompt: 'Вопрос ' + i }));
    const storiesPerPlayer = Math.min(3, n);
    const host = await post('create', { questions, storiesPerPlayer });
    const { code } = host;
    const expected = { code, questions, storiesPerPlayer, phase: 'lobby', full: false };
    const form = submission(code, 'Гость', questions.map((_, i) => 'История ' + i));
    assert.deepEqual(await post('form', { code: code.toLowerCase() }), expected);
    for (const invalid of [
      { submissionId: undefined }, { submissionId: 'aa' }, { submissionId: 'z'.repeat(64) },
      { name: ' ' }, { name: 'A'.repeat(21) }, { answers: {} }, { answers: form.answers.slice(1) },
      { answers: [...form.answers, 'Лишний'] }, { answers: form.answers.map(() => ' ') },
      { answers: form.answers.map(() => 'А'.repeat(161)) },
    ]) await post('submit', { ...form, ...invalid }, 400);
    assert.deepEqual((await post('state', host)).players, []);
    const [first, retry] = await Promise.all([post('submit', form), post('submit', form)]);
    assert.deepEqual(first, retry);
    assert.deepEqual(Object.keys(first).sort(), ['code', 'token']);
    assert.notEqual(first.token, form.submissionId);
    await post('submit', { ...form, name: 'Ещё один гость' }, 409);
    await post('submit', { ...form, answers: form.answers.map(() => 'Замена') }, 409);
    await post('submit', submission(code, ' гость ', form.answers), 409);
    await post('join', { code, name: form.name }, 409);
    assert.deepEqual(await post('form', host), expected);
    const guest = await post('state', first);
    assert.equal(guest.role, 'player');
    assert.equal(guest.players.length, 1);
    assert.equal(guest.players[0].ready, true);
    assert.deepEqual(guest.me, { id: guest.players[0].id });
    for (const creds of [host, first, { code }]) {
      const serialized = JSON.stringify(await post('state', creds));
      for (const value of [...form.answers, form.submissionId, first.token]) assert.ok(!serialized.includes(value));
    }
    for (const ready of [false, true]) {
      await post('action', { ...first, type: 'answers', answers: form.answers, ready }, 409);
    }
    await post('action', { ...first, type: 'start' }, 403);
    await post('action', { ...host, type: 'start' }, 409);
    await post('submit', submission(code, 'Аня', form.answers));
    await post('submit', submission(code, 'Ира', form.answers));
    assert.equal((await post('form', { code })).phase, 'lobby');
    const board = await post('action', { ...host, type: 'start' });
    assert.equal(board.cards.length, storiesPerPlayer * 3);
    assert.deepEqual(await post('form', { code }), { ...expected, phase: 'board' });
    assert.deepEqual(await post('submit', form), first);
    await post('submit', submission(code, 'Опоздавший', form.answers), 409);
    const vote = await post('action', { ...host, type: 'pick', cardId: board.cards[0].id });
    assert.equal(vote.round.answer, form.answers[vote.round.q]);
    assert.deepEqual(await post('form', { code }), { ...expected, phase: 'vote' });
  }
});

test('Заполненная комната принимает повтор, но удалённую анкету повтор не восстанавливает', async t => {
  const { post } = await start(t);
  const host = await post('create', settings);
  const { code } = host;
  const form = submission(code, 'Гость', ['Музыка']);
  const guest = await post('submit', form);
  const pending = { code, ...await post('transfer', guest) };
  for (let i = 1; i < 16; i++) await post('submit', submission(code, 'Игрок ' + i, ['Рок']));
  assert.equal((await post('form', { code })).full, true);
  assert.deepEqual(await post('submit', form), guest);
  await post('submit', submission(code, 'Лишний', ['Джаз']), 409);
  const playerId = (await post('state', guest)).me.id;
  await post('action', { ...host, type: 'remove', playerId });
  await post('redeem', pending, 409);
  await post('state', guest, 401);
  await post('submit', form, 409);
  assert.equal((await post('form', { code })).full, false);
  assert.equal((await post('state', host)).players.length, 15);
});

test('Ссылка на телефон доступна только готовому игроку, действует один раз и только в своей комнате', async t => {
  const { post } = await start(t);
  const host = await post('create', settings);
  const { code } = host;
  const other = await post('create', settings);
  await post('transfer', host, 403);
  await post('transfer', { code }, 403);
  await post('transfer', { code, token: 'bad' }, 401);
  const legacy = await post('join', { code, name: 'Саша' });
  await post('transfer', legacy, 409);
  await post('action', { ...legacy, type: 'answers', answers: ['Джаз'], ready: true });
  const guest = await post('submit', submission(code, 'Игрок', ['Скрипка']));
  await post('submit', submission(code, 'Ира', ['Зима']));
  const transfer = async player => ({ code, ...await post('transfer', player) });
  const old = await transfer(guest);
  const current = await transfer(guest);
  assert.match(current.ticket, /^[A-Za-z0-9_-]{32}$/);
  assert.notEqual(current.ticket, guest.token);
  await post('redeem', old, 409);
  await post('redeem', { ...current, code: other.code }, 409);
  await post('redeem', { code, ticket: 'invalid' }, 409);
  const expired = await transfer(legacy);
  const now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now + 5 * 60_000 + 1);
  await post('redeem', expired, 409);
  clock.mock.restore();
  await post('action', { ...host, type: 'start' });
  const phone = await post('redeem', current);
  assert.deepEqual(Object.keys(phone).sort(), ['code', 'token']);
  await post('redeem', current, 409);
  assert.deepEqual(await post('state', phone), await post('state', guest));
  const game = await post('state', phone);
  assert.equal(game.players.length, 3);
  assert.equal(game.me.answers, undefined);
  assert.equal(game.role, 'player');
  const late = await transfer(phone);
  await post('action', { ...host, type: 'finish' });
  await post('redeem', late, 409);
  await post('transfer', guest, 409);
});

test('После перезапуска SQLite сохраняет ответы и сеанс, временная ссылка перестаёт действовать', async t => {
  const dataDir = mkdtempSync(join(tmpdir(), 'year-stories-form-'));
  const before = await start(t, '', undefined, dataDir);
  const host = await before.post('create', settings);
  const form = submission(host.code, 'Гость', ['Тестовая песня']);
  const player = await before.post('submit', form);
  const transfer = await before.post('transfer', player);
  await before.close();

  const db = new DatabaseSync(join(dataDir, 'rooms.sqlite'), { readOnly: true });
  const { payload } = db.prepare('SELECT payload FROM rooms WHERE code = ?').get(host.code);
  db.close();
  assert.ok(!payload.includes(form.submissionId));
  assert.ok(!payload.includes(player.token));
  assert.ok(!payload.includes(transfer.ticket));
  assert.deepEqual(JSON.parse(payload).players[0].answers, form.answers);

  const { post } = await start(t, '', undefined, dataDir);
  assert.deepEqual(await post('submit', form), player);
  await post('redeem', { code: host.code, ...transfer }, 409);
  assert.equal((await post('state', player)).me.answers, undefined);
  assert.equal((await post('state', host)).players.length, 1);
  await post('action', { ...player, type: 'answers', ready: false, answers: [] }, 409);
});

// Synthetic uniform grey JPEG. Every block has zero DC delta and an immediate
// end-of-block. Two 8-bit codes per component let us exercise real upload sizes.
function jpeg(size = 8) {
  function segment(marker, values) {
    const n = values.length + 2;
    return Buffer.from([255, marker, n >> 8, n & 255, ...values]);
  }
  const dimension = [size >> 8, size & 255];
  const counts = Array(16).fill(0);
  counts[7] = 1;
  return Buffer.concat([
    Buffer.from([255, 216]),
    segment(224, [74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    segment(219, [0, ...Array(64).fill(1)]),
    segment(192, [8, ...dimension, ...dimension, 3, 1, 17, 0, 2, 17, 0, 3, 17, 0]),
    segment(196, [0, ...counts, 0, 16, ...counts, 0]),
    segment(218, [3, 1, 0, 2, 0, 3, 0, 0, 63, 0]),
    Buffer.alloc(6 * Math.ceil(size / 8) ** 2),
    Buffer.from([255, 217]),
  ]);
}
const photoData = b => 'data:image/jpeg;base64,' + b.toString('base64');
const photoTopic = { title: 'Кадр года', prompt: 'Выберите фото', type: 'image' };
const photoURL = (base, code, cardId) => base + '/api/photo/' + code + '/' + cardId;

test('Фото доступны только в открытой карточке и переживают перезапуск, в выдаче JSON их нет', async t => {
  const dataDir = mkdtempSync(join(tmpdir(), 'year-stories-photos-'));
  const before = await start(t, '', undefined, dataDir);
  const questions = [photoTopic, { ...settings.questions[0], type: 'text' }, photoTopic];
  const admin = await before.post('create', { questions });
  const { code } = admin;
  const other = await before.post('create', settings);
  assert.deepEqual((await before.post('form', { code })).questions, questions);
  const sessions = [], forms = [];
  for (let i = 1; i <= 3; i++) {
    const form = submission(code, 'Гость ' + i,
      [photoData(jpeg(i * 8)), 'Музыка ' + i, photoData(jpeg(128 + i * 8))]);
    const player = await before.post('submit', form);
    sessions.push(player);
    forms.push(form);
    assert.deepEqual(await before.post('submit', form), player);
    await before.post('submit', { ...form, answers: [...form.answers].reverse() }, 409);
    await before.post('action', { ...player, type: 'answers', answers: ['а', 'б', 'в'], ready: true }, 409);
    assert.equal((await before.post('state', player)).me.answers, undefined);
  }
  const board = await before.post('action', { ...admin, type: 'start' });
  assert.equal(board.cards.length, 9);
  const cardId = board.cards[0].id;
  const url = photoURL(before.base, code, cardId);
  assert.equal((await fetch(url)).status, 404);
  const vote = await before.post('action', { ...admin, type: 'pick', cardId });
  assert.equal(vote.round.answer, '');
  assert.equal(vote.round.authorId, undefined);
  const first = await fetch(url);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('cache-control'), 'no-store');
  assert.equal(first.headers.get('content-type'), 'image/jpeg');
  assert.equal(first.headers.get('cross-origin-resource-policy'), 'same-origin');
  const bytes = Buffer.from(await first.arrayBuffer());
  await before.close();

  const db = new DatabaseSync(join(dataDir, 'rooms.sqlite'), { readOnly: true });
  const { payload } = db.prepare('SELECT payload FROM rooms WHERE code = ?').get(code);
  const stored = db.prepare('SELECT count(*) AS n FROM photos WHERE room = ? AND typeof(jpeg) = ?').get(code, 'blob');
  db.close();
  assert.equal(stored.n, 6);
  assert.ok(!payload.includes('data:image/'));
  const privateAnswer = JSON.parse(payload).players[0].answers[0];

  const { base, post } = await start(t, '', undefined, dataDir);
  assert.deepEqual(await post('submit', forms[0]), sessions[0]);
  const missing = await fetch(photoURL(base, other.code, cardId));
  const unknown = await fetch(photoURL(base, 'IIIII', cardId));
  assert.equal(missing.status, 404);
  assert.equal(unknown.status, 404);
  assert.equal(await missing.text(), await unknown.text());
  const action = (type, id) => post('action', { ...admin, type, cardId: id, force: true });
  let bonuses = 0;
  for (const card of board.cards) {
    if (card.id !== cardId) await action('pick', card.id);
    const currentURL = photoURL(base, code, card.id);
    const current = await fetch(currentURL);
    const image = card.q !== 1;
    assert.equal(current.status, image ? 200 : 404);
    for (const session of [{ code }, admin, ...sessions]) {
      const shown = await post('state', session);
      assert.equal(shown.round.authorId, undefined);
      assert.equal(shown.round.answer === '', image);
      assert.doesNotMatch(JSON.stringify(shown), /data:image|\/api\/photo/);
      assert.ok(!JSON.stringify(shown).includes(privateAnswer));
    }
    const { round } = await action('reveal', card.id);
    const index = board.players.findIndex(p => p.id === round.authorId);
    if (image) {
      const got = Buffer.from(await current.arrayBuffer());
      assert.equal(photoData(got), forms[index].answers[card.q]);
      if (card.id === cardId) assert.deepEqual(got, bytes);
      assert.equal((await fetch(currentURL)).status, 200);
    } else assert.equal(round.answer, forms[index].answers[card.q]);
    if (round.surprise) {
      bonuses++;
      await action('bonus', card.id);
      assert.equal((await fetch(currentURL)).status, image ? 200 : 404);
    }
    await action('next', card.id);
    assert.equal((await fetch(currentURL)).status, 404);
  }
  assert.equal(bonuses, 2);
});

test('JPEG проверяется на сервере. Нельзя подменить формат, пронести метаданные или войти без анкеты', async t => {
  const { post } = await start(t);
  const { code } = await post('create', { questions: [photoTopic] });
  await post('create', { questions: [{ ...photoTopic, type: 'file' }] }, 400);
  await post('create', { questions: Array(3).fill(photoTopic), demo: true }, 400);
  await post('join', { code, name: 'Пользователь' }, 409);
  const sample = jpeg();
  const valid = photoData(sample);
  const metadata = marker => Buffer.concat([sample.subarray(0, 20),
    Buffer.from([255, marker, 0, 8, 69, 120, 105, 102, 0, 0]), sample.subarray(20)]);
  for (const invalid of [
    '', null, {}, 'Произвольный текст', valid.replace('jpeg', 'png'), valid + '!',
    photoData(Buffer.from('not a jpeg')), photoData(sample.subarray(0, -2)),
    photoData(Buffer.concat([sample, Buffer.from('extra')])),
    photoData(metadata(225)), photoData(metadata(254)), photoData(metadata(226)),
    photoData(jpeg(0)), photoData(jpeg(1601)), photoData(Buffer.from([255, 216, 255, 217])),
  ]) await post('submit', submission(code, 'Гость', [invalid]), 400);
  await post('submit', submission(code, 'Гость', [photoData(Buffer.alloc(240 * 1024 + 1))]), 413);
  await post('submit', submission(code, 'Гость', ['x'.repeat(3400 * 1024)]), 413);
  assert.deepEqual((await post('state', { code })).players, []);
  const ten = await post('create', { questions: Array(10).fill(photoTopic) });
  const form = submission(ten.code, 'Гость', Array(10).fill(photoData(jpeg(1600))));
  await post('action', { ...ten, type: 'answers', answers: [form.answers[0]] }, 413);
  const player = await post('submit', form);
  assert.equal((await post('state', player)).players[0].ready, true);
});

test('Квота откатывает всю анкету, удаление игрока освобождает место для фото', async t => {
  const { post } = await start(t, 'https://test.example', undefined, ':memory:', 0.001);
  const host = await post('create', { questions: [photoTopic, photoTopic] });
  const { code } = host;
  const small = photoData(jpeg(8));
  await post('submit', submission(code, 'Гость', [small, photoData(jpeg(128))]), 507);
  assert.equal((await post('state', host)).players.length, 0);
  const form = submission(code, 'Гость', [small, small]);
  const guest = await post('submit', form);
  const second = submission(code, 'Второй', [small, photoData(jpeg(72))]);
  await post('submit', second, 507);
  assert.deepEqual(await post('submit', form), guest);
  const playerId = (await post('state', guest)).me.id;
  await post('action', { ...host, type: 'remove', playerId });
  await post('submit', second);
  await post('submit', form, 409);
});

test('Wi-Fi открывает фотографии только для разрешённых комнат', async t => {
  const { post } = await start(t);
  const admin = await post('create', { questions: [photoTopic] });
  const { code } = admin;
  const other = await post('create', settings);
  await post('wifi', { ...other, enabled: true });
  const mobile = new URL((await post('state', other)).joinUrl).origin;
  for (let i = 0; i < 3; i++) await post('submit', submission(code, 'Игрок ' + i, [photoData(jpeg())]));
  const board = await post('action', { ...admin, type: 'start' });
  const cardId = board.cards[0].id;
  await post('action', { ...admin, type: 'pick', cardId });
  const url = photoURL(mobile, code, cardId);
  assert.equal((await fetch(url)).status, 403);
  await post('wifi', { ...admin, enabled: true });
  assert.equal((await fetch(url)).status, 200);
  await post('wifi', { ...admin, enabled: false });
  assert.equal((await fetch(url)).status, 403);
});
