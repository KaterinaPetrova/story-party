import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createRoom, restoreRoom, state, submitForm } from '../game.mjs';
import { awards, recordRound } from '../awards.mjs';
import { final, stage } from '../public/game.js';

const reload = room => restoreRoom(JSON.parse(JSON.stringify(room)));

// Give every author a distinct topic, then open the cards in a known order.
function setup() {
  const names = ['Анна', 'Борис', 'Вера', 'Глеб'];
  const questions = names.map(title => ({ title, prompt: 'Что запомнилось?' }));
  const { room, token: host } = createRoom('ABCDE', { questions, storiesPerPlayer: 1, surprises: false });
  const tokens = names.map((name, i) => submitForm(room, {
    name, submissionId: String(i).repeat(64), answers: questions.map(() => 'История'),
  }));
  act(room, host, { type: 'start' });
  const ids = room.players.map(p => p.id);
  const round = (author, votes) => {
    const cardId = room.cards.find(c => c.authorId === ids[author]).id;
    act(room, host, { type: 'pick', cardId });
    votes.forEach((value, i) => {
      if (value === null) return;
      const choice = ids[value];
      act(room, tokens[i], { type: 'vote', cardId, choice, bet: author === 0 && i === 3 });
    });
    act(room, host, { type: 'reveal', cardId, force: true });
    act(room, host, { type: 'next', cardId });
  };
  return { room, host, tokens, ids, round };
}

function play() {
  const game = setup();
  const { room, host, ids: [a, b], round } = game;
  assert.throws(() => act(room, host, { type: 'award', step: 0 }), { status: 409 });
  round(0, [0, 0, null, 0]);
  round(1, [1, 0, 0, 2]);
  round(2, [2, 3, 0, 0]);
  assert.equal(state(room).finish.ceremony, undefined);
  round(3, [1, 2, 0, 1]);
  const expected = [
    { kind: 'detective', ids: [a], value: 2 },
    { kind: 'mystery', ids: [game.ids[3]], value: 0 },
    { kind: 'book', ids: [a], value: 1 },
    { kind: 'oracle', ids: [a], value: 1 },
    { kind: 'duo', pairs: [[a, b]], value: 2 },
    { kind: 'suspect', ids: [a], value: 3 },
  ];
  return { ...game, expected };
}

test('Шесть номинаций видны по одной на всех экранах, а ставка считается одной догадкой', () => {
  const { room, host, tokens, expected } = play();
  const before = state(room).players;
  assert.deepEqual(before.map(p => p.score), [2, 1, 0, 2]);
  assert.deepEqual(before.map(p => p.predictionScore), [0, 0, 0, 0]);
  assert.deepEqual(before.map(p => p.correctGuesses), [2, 1, 0, 1]);
  let saved = room;
  for (let step = 0; step <= expected.length + 1; step++) {
    for (const token of [null, host, ...tokens]) {
      const view = state(saved, token);
      assert.equal(view.phase, 'finished');
      assert.deepEqual(view.players, before);
      assert.deepEqual(view.finish.ceremony, { step, total: 6, awards: expected.slice(0, step) });
      assert.doesNotMatch(JSON.stringify(view), /"(stats|hits|list|votes|mistaken)":/);
    }
    if (step > expected.length) break;
    const action = { type: 'award', step };
    act(saved, host, action);
    assert.throws(() => act(saved, host, action), { status: 409 });
    saved = reload(saved);
  }
  assert.throws(() => act(saved, host, { type: 'award', step: 7 }), { status: 409 });
});

test('Ведущий может открыть все награды сразу. Пропущенный шаг, гости и повторный запрос отклоняются', () => {
  const { room, host, tokens, expected } = play();
  const before = state(room);
  const all = { type: 'award', all: true, step: 0 };
  assert.throws(() => act(room, null, all), { status: 401 });
  assert.throws(() => act(room, tokens[0], all), { status: 403 });
  for (const step of [undefined, '0', -1, 1, 6, 100]) {
    assert.throws(() => act(room, host, { ...all, step }), { status: 409 });
  }
  assert.deepEqual(state(room), before);
  act(room, host, all);
  const after = state(reload(room));
  assert.deepEqual(after.finish.ceremony, { step: 7, total: 6, awards: expected });
  assert.deepEqual(after.players, before.players);
  assert.throws(() => act(room, host, all), { status: 409 });
});

test('Через пять минут после финала награды доступны даже без ведущего и после перезапуска', t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { room, host, expected } = play();
  act(room, host, { type: 'award', step: 0 });
  now += 299_999;
  const saved = reload(room);
  assert.equal(state(saved).finish.ceremony.step, 1);
  now++;
  assert.deepEqual(state(saved).finish.ceremony, { step: 7, total: 6, awards: expected });
  assert.throws(() => act(saved, host, { type: 'award', step: 1 }), { status: 409 });
});

test('Пустая партия и прогноз без голосов не запускают вручение', () => {
  for (const playCard of [false, true]) {
    const { room, host, round } = setup();
    if (playCard) round(0, [0, null, null, null]);
    act(room, host, { type: 'finish' });
    assert.equal(state(room).finish.ceremony, undefined);
    assert.throws(() => act(room, host, { type: 'award', step: 0 }), { status: 409 });
  }
});

test('Ничьи делят игроки и пары. При одинаковой узнаваемости нет противоположных наград', () => {
  const room = { players: ['a', 'b', 'c', 'd'].map(id => ({ id })) };
  for (const [author, votes] of Object.entries({
    a: { a: 1, b: 'a', c: 'b' },
    b: { b: 1, a: 'b', d: 'a' },
    c: { c: 1, d: 'c', a: 'd' },
    d: { d: 1, c: 'd', b: 'c' },
  })) {
    room.round = { votes };
    recordRound(room, author);
  }
  const ids = ['a', 'b', 'c', 'd'];
  assert.deepEqual(awards(room), [
    { kind: 'detective', ids, value: 1 },
    { kind: 'oracle', ids, value: 1 },
    { kind: 'duo', pairs: [['a', 'b'], ['c', 'd']], value: 2 },
    { kind: 'suspect', ids, value: 1 },
  ]);
});

test('Парам нужны взаимные попадания. При равной взаимности решает сумма угадываний', () => {
  const room = { players: ['a', 'b', 'c'].map(id => ({ id })) };
  const giveHits = (author, voter, n) => {
    room.round = { votes: { [voter]: author } };
    for (let i = 0; i < n; i++) recordRound(room, author);
  };
  const duo = () => awards(room).find(a => a.kind === 'duo');
  giveHits('a', 'b', 5);
  giveHits('c', 'b', 2);
  assert.equal(duo(), undefined);
  giveHits('b', 'a', 1);
  giveHits('b', 'c', 1);
  assert.deepEqual(duo(), { kind: 'duo', pairs: [['a', 'b']], value: 6 });
  giveHits('b', 'c', 1);
  assert.deepEqual(duo(), { kind: 'duo', pairs: [['b', 'c']], value: 4 });
});

test('Открытие карточек наград и пропуск вручения доступны только ведущему', () => {
  const { room, host, tokens } = play();
  const forHost = () => final(state(room, host), false);
  const forGuest = () => final(state(room, tokens[0]), false);
  assert.match(forHost(), /Вручить номинации/);
  assert.match(forHost(), /Показать все сразу/);
  assert.doesNotMatch(forGuest(), /data-do="(award|allAwards)"|Шерлок вечера/);
  act(room, host, { type: 'award', step: 0 });
  assert.match(forGuest(), /Шерлок вечера/);
  assert.doesNotMatch(forGuest(), /Открыть все|Следующая номинация|Тёмная лошадка/);
  assert.match(forHost(), /Следующая номинация/);
  act(room, host, { type: 'award', step: 1, all: true });
  const recap = final(state(room), true);
  for (const title of ['Шерлок вечера', 'Тёмная лошадка', 'Открытая книга', 'Я так и знал',
    'Телепатическая связь', 'Подозреваемый № 1']) assert.ok(recap.includes(title));
  assert.equal(recap.match(/<article /g).length, 6);
  assert.equal(recap.match(/class="medal"/g).length, 6);
  assert.doesNotMatch(recap, /Родственные души|Вручить номинации/);
});

test('На фото и текстовой карточке до конца паузы виден только ошибочный вариант', t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  for (const type of ['text', 'image']) {
    const { room, host, tokens, ids } = setup();
    const card = room.cards.find(c => c.authorId === ids[0]);
    room.questions[card.q] = { type, title: 'Вопрос', prompt: 'Угадайте автора' };
    const cardId = card.id;
    act(room, host, { type: 'pick', cardId });
    for (const i of [2, 3]) act(room, tokens[i], { type: 'vote', cardId, choice: ids[1], bet: true });
    act(room, host, { type: 'reveal', cardId, force: true });
    for (const token of [null, host, ...tokens]) {
      const pause = stage(state(room, token));
      assert.match(pause, /Коллективное заблуждение/);
      assert.match(pause, /2 из 2/);
      assert.match(pause, /Борис/);
      assert.doesNotMatch(pause, /Анна|Вера|Глеб|data-do=/);
    }
    now += 3000;
    const outcome = stage(state(room, host));
    assert.match(outcome, /Анна/);
    assert.match(outcome, /Слово автору!<\/p>/);
    assert.doesNotMatch(outcome, /почему друзья|Что было дальше/);
    for (const voter of ['Вера', 'Глеб']) {
      const row = outcome.split('</tr>').find(html => html.includes(voter));
      assert.match(row, /Борис[\s\S]*×2[\s\S]*Мимо, −1/);
    }
    assert.equal(outcome.includes('/api/photo/'), type === 'image');
    assert.match(stage(state(room, tokens[2])), /Мимо, −1/);
  }
});
