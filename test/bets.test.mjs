import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createRoom, GameError, restoreRoom, state, submitForm } from '../game.mjs';
import { facts } from '../facts.mjs';
import { final, stage } from '../public/game.js';

// One author per topic lets us select a known author despite the random deal.
function setup() {
  const names = ['Аня', 'Миша', 'Саша', 'Вера', 'Паша'];
  const questions = names.map((_, i) => ({ title: 'Тема ' + i, prompt: 'История?' }));
  const { room, token: host } = createRoom('ABCDE', { questions, storiesPerPlayer: 1, surprises: false });
  const tokens = names.map((name, i) => submitForm(room, {
    name, submissionId: String(i).repeat(64), answers: questions.map((_, q) => `Фраза ${i}.${q}`),
  }));
  act(room, host, { type: 'start' });
  const ids = room.players.map(p => p.id);
  const cards = ids.map(id => room.cards.find(card => card.authorId === id));
  return { room, host, tokens, ids, cards };
}

const reload = room => restoreRoom(JSON.parse(JSON.stringify(room)));

test('«Я тебя знаю!» Ставка видна только игроку до раскрытия. Верный ответ даёт +2, ошибка −1', () => {
  const { room, host, tokens, ids, cards } = setup();
  const cardId = cards[0].id;
  act(room, host, { type: 'pick', cardId });
  const ballot = { type: 'vote', cardId, choice: ids[0], bet: true };
  const before = state(room, host);
  assert.ok(before.players.every(p => !('betsUsed' in p) && !('betsWon' in p)));
  act(room, tokens[1], ballot);
  const saved = reload(room);
  assert.equal(state(saved, tokens[1]).me.bet, true);
  assert.equal(state(saved, tokens[1]).me.betsLeft, 2);
  assert.equal(state(saved, tokens[2]).me.betsLeft, 3);
  for (const token of [null, host, tokens[2]]) {
    const view = state(saved, token);
    assert.deepEqual(view.players, before.players);
    assert.deepEqual(view.round, { ...before.round, voted: 1 });
    assert.equal(view.round.bets, undefined);
  }
  act(saved, tokens[2], { ...ballot, choice: ids[3] });
  act(saved, tokens[3], { ...ballot, bet: false });
  act(saved, tokens[4], { type: 'vote', cardId, choice: ids[1] });
  act(saved, tokens[0], { type: 'vote', cardId, choice: ids[2] });
  assert.deepEqual(state(saved).players, before.players);
  act(saved, host, { type: 'reveal', cardId });
  const { round, players } = state(saved);
  assert.deepEqual(new Set(round.bets), new Set([ids[1], ids[2]]));
  assert.deepEqual(round.correct, [ids[1], ids[3]]);
  assert.equal(round.prediction, ids[2]);
  assert.equal(round.predictionAwarded, false);
  assert.deepEqual(players.map(p => p.score), [0, 2, -1, 1, 0]);
  assert.deepEqual(players.map(p => p.correctGuesses), [0, 1, 0, 1, 0]);
  assert.deepEqual(players.map(p => p.betsUsed), [0, 1, 1, 0, 0]);
  assert.deepEqual(players.map(p => p.betsWon), [0, 1, 0, 0, 0]);
  assert.throws(() => act(saved, host, { type: 'reveal', cardId }), GameError);
  assert.deepEqual(state(reload(saved)).players, players);
});

test('Ошибки и повторная отправка не расходуют ставки. На свой прогноз ставить нельзя', () => {
  const { room, host, tokens, ids, cards } = setup();
  const cardId = cards[0].id;
  act(room, host, { type: 'pick', cardId });
  const bet = { type: 'vote', cardId, choice: ids[0], bet: true };
  assert.throws(() => act(room, host, bet), GameError);
  assert.throws(() => act(room, tokens[0], { ...bet, choice: ids[1] }), { status: 400 });
  assert.equal(state(room, tokens[0]).me.betsLeft, 3);
  for (const invalid of [{ choice: ids[1] }, { choice: 'unknown' }, { cardId: cards[1].id }, { bet: 'true' }]) {
    assert.throws(() => act(room, tokens[1], { ...bet, ...invalid }), GameError);
  }
  assert.equal(state(room).round.voted, 0);
  assert.equal(state(room, tokens[1]).me.betsLeft, 3);
  act(room, tokens[1], bet);
  assert.throws(() => act(room, tokens[1], bet), GameError);
  assert.throws(() => act(room, tokens[1], { ...bet, choice: ids[2], bet: false }), GameError);
  assert.equal(state(room, tokens[1]).me.betsLeft, 2);
  assert.equal(state(room, tokens[1]).me.vote, ids[0]);
  act(room, tokens[2], { ...bet, bet: false });
  assert.throws(() => act(room, tokens[2], bet), GameError);
  assert.equal(state(room, tokens[2]).me.betsLeft, 3);
  act(room, host, { type: 'reveal', cardId, force: true });
  assert.deepEqual(state(room).players.map(p => p.score), [0, 2, 1, 0, 0]);
});

function checkDots(html, left) {
  const dots = html.match(/<span [^>]*class="bet-dots"[^>]*>[\s\S]*?<\/span>/g) ?? [];
  assert.equal(dots.length, 1);
  assert.match(dots[0], /role="img"/);
  assert.ok(dots[0].includes(`aria-label="Доступно ставок — ${left} из 3"`));
  assert.doesNotMatch(dots[0], /aria-hidden="true"/);
  assert.equal((dots[0].match(/<i class="left">/g) ?? []).length, left);
  assert.equal((dots[0].match(/<i class="spent">/g) ?? []).length, 3-left);
  assert.doesNotMatch(html.replace(/<[^>]+>/g, ''), /Осталось \d из 3|Все 3 ставки использованы|Доступно ставок/);
}

test('Три ставки на игрока за партию. После исчерпания остаются обычные голоса', () => {
  const game = setup();
  const { host, tokens, ids, cards } = game;
  let room = game.room;
  for (let i = 1; i <= 4; i++) {
    const cardId = cards[i].id;
    act(room, host, { type: 'pick', cardId });
    assert.ok(!state(room, tokens[0]).me.bet);
    const vote = { type: 'vote', cardId, choice: ids[i] };
    const before = stage(state(room, tokens[0]));
    checkDots(before, 4-i);
    if (i <= 3) {
      act(room, tokens[0], { ...vote, bet: true, choice: ids[4] });
      const after = stage(state(room, tokens[0]));
      assert.match(after, /Ставка ×2 принята/);
      checkDots(after, 3-i);
    } else {
      assert.doesNotMatch(before, /id="bet"/);
      assert.equal(state(room, tokens[0]).me.betsLeft, 0);
      assert.throws(() => act(room, tokens[0], { ...vote, bet: true }), { status: 409 });
      assert.equal(state(room).round.voted, 0);
      act(room, tokens[0], vote);
      act(room, tokens[1], { ...vote, bet: true });
    }
    act(room, host, { type: 'reveal', cardId, force: true });
    assert.equal(state(room).players[0].score, i <= 3 ? -i : -2);
    act(room, host, { type: 'next', cardId });
    room = reload(room);
    assert.equal(state(room, tokens[0]).me.betsLeft, Math.max(0, 3 - i));
  }
  act(room, host, { type: 'finish' });
  const [a, b] = state(room).players;
  assert.deepEqual([a.score, a.correctGuesses, a.betsUsed, a.betsWon], [-2, 1, 3, 0]);
  assert.deepEqual([b.score, b.correctGuesses, b.betsUsed, b.betsWon], [2, 1, 1, 1]);
});

test('Ставка не удваивает новость. За автора со ставкой и бонус в свой ход можно получить три очка', () => {
  const { room, host, tokens, ids, cards } = setup();
  const cardId = cards[1].id;
  cards[1].surprise = facts[0];
  act(room, tokens[0], { type: 'pick', cardId });
  act(room, tokens[0], { type: 'vote', cardId, choice: ids[1], bet: true });
  act(room, host, { type: 'reveal', cardId, force: true });
  act(room, host, { type: 'bonus', cardId });
  act(room, tokens[0], { type: 'guess', cardId, choice: facts[0].correct });
  act(room, host, { type: 'next', cardId });
  const view = state(reload(room), tokens[0]);
  const p = view.players[0];
  assert.deepEqual([p.score, p.bonusScore, p.correctGuesses, p.betsUsed, p.betsWon], [3, 1, 1, 1, 1]);
  assert.equal(view.me.betsLeft, 2);
});

test('Старое голосование без ставок сохраняет голоса, очки за новости и число угаданных авторов', () => {
  const { room, host, tokens, ids, cards } = setup();
  const cardId = cards[0].id;
  act(room, host, { type: 'pick', cardId });
  act(room, tokens[1], { type: 'vote', cardId, choice: ids[0] });
  room.players[1].score = 4;
  room.players[1].bonusScore = 1;
  for (const p of room.players) {
    delete p.betsUsed;
    delete p.betsWon;
    delete p.correctGuesses;
  }
  delete room.round.bets;
  const saved = reload(room);
  const me = state(saved, tokens[1]).me;
  assert.equal(me.vote, ids[0]);
  assert.equal(me.betsLeft, 3);
  act(saved, tokens[2], { type: 'vote', cardId, choice: ids[0], bet: true });
  act(saved, host, { type: 'reveal', cardId, force: true });
  const { players } = state(saved);
  assert.deepEqual(players.map(p => p.correctGuesses), [0, 4, 1, 0, 0]);
  assert.deepEqual(players.map(p => p.score), [0, 5, 2, 0, 0]);
  assert.deepEqual(players.map(p => p.betsUsed), [0, 0, 1, 0, 0]);
});

test('На телефоне ставка доступна только угадывающему. После голосования видны остаток и результат', () => {
  const { room, host, tokens, ids, cards } = setup();
  const cardId = cards[0].id;
  act(room, host, { type: 'pick', cardId });
  const screen = token => stage(state(room, token));
  for (const token of [null, host, tokens[0]]) assert.doesNotMatch(screen(token), /id="bet"|bet-dots/);
  checkDots(screen(tokens[1]), 3);
  assert.match(screen(tokens[1]), /id="bet"[^>]+role="switch"/);
  assert.doesNotMatch(screen(tokens[1]), /id="bet"[^>]+checked/);
  act(room, tokens[1], { type: 'vote', cardId, bet: true, choice: ids[2] });
  act(room, tokens[2], { type: 'vote', cardId, bet: true, choice: ids[0] });
  assert.doesNotMatch(screen(tokens[1]), /id="bet"/);
  assert.match(screen(tokens[1]), /Ставка ×2 принята/);
  checkDots(screen(tokens[1]), 2);
  act(room, host, { type: 'reveal', cardId, force: true });
  const mine = token => screen(token).match(/<tr class="mine">[\s\S]*?<\/tr>/)[0];
  assert.match(mine(tokens[1]), /Миша[\s\S]*Саша[\s\S]*×2[\s\S]*Мимо, −1/);
  assert.match(mine(tokens[2]), /Саша[\s\S]*Аня[\s\S]*×2[\s\S]*Верно, \+2/);
  act(room, host, { type: 'next', cardId });
  act(room, host, { type: 'finish' });
  const results = final(state(room, host));
  assert.match(results, /Угадано 0 из 1 · Удачных ставок 0 из 1/);
  assert.match(results, /Угадано 1 из 1 · Удачных ставок 1 из 1/);
});

test('Нулевой счёт может выиграть у отрицательного, а лучшим результатом может быть −1', t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { room, host, tokens, ids, cards } = setup();
  for (const i of [0, 1]) {
    const cardId = cards[i].id;
    act(room, host, { type: 'pick', cardId });
    for (let j = 0; j < tokens.length; j++) {
      if (j === i) continue;
      const choice = ids.find(id => id !== ids[i] && id !== ids[j]);
      act(room, tokens[j], { type: 'vote', cardId, bet: true, choice });
    }
    act(room, host, { type: 'reveal', cardId, force: true });
    now += 3100;
    act(room, host, { type: 'next', cardId });
    const copy = reload(room);
    act(copy, host, { type: 'finish' });
    const results = final(state(copy, host));
    assert.match(results, i === 0 ? /<h1>Аня<\/h1>\s*<p>0 очков/ : /<h1>Аня, Миша<\/h1>\s*<p>−1 очко/);
  }
});
