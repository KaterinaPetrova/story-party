import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createRoom, GameError, restoreRoom, state, submitForm } from '../game.mjs';
import { facts } from '../facts.mjs';

// Each player has a distinct topic, so opening the first player's story is deterministic.
function setup(n) {
  const questions = Array.from({ length: n }, (_, i) => ({ title: 'Тема ' + i, prompt: 'Что случилось?' }));
  const { room, token: host } = createRoom('ABCDE', { questions, storiesPerPlayer: 1 });
  const tokens = questions.map((_, i) => submitForm(room, {
    name: 'Игрок ' + i, submissionId: String(i).repeat(64), answers: questions.map(() => 'История'),
  }));
  act(room, host, { type: 'start' });
  const ids = room.players.map(p => p.id);
  const card = room.cards.find(c => c.authorId === ids[0]);
  card.surprise = facts[0];
  const cardId = card.id;
  act(room, host, { type: 'pick', cardId });
  function vote(i, choice, bet = false) {
    act(room, tokens[i], { type: 'vote', cardId, choice: ids[choice], bet });
  }
  return { room, host, ids, tokens, cardId, vote };
}

test('Коллективное заблуждение. Три секунды до раскрытия, в том числе после перезапуска', t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { room, host, ids, tokens, cardId, vote } = setup(4);
  vote(0, 1);         // The author's prediction is not a fourth guess.
  vote(1, 0, true);
  vote(2, 1, true);   // A stake is still one vote.
  vote(3, 1);
  const before = state(room, host);
  const { voteEndsAt, ...untimedRound } = before.round;
  assert.equal(voteEndsAt, now + 45_000);
  assert.equal(before.round.mistake, undefined);
  assert.throws(() => act(room, tokens[1], { type: 'reveal', cardId }), { status: 403 });
  act(room, host, { type: 'reveal', cardId });
  const mistake = { playerId: ids[1], count: 2, total: 3 };
  assert.equal(state(room).phase, 'suspense');
  assert.equal(state(room).round.waitMs, 3000);
  const snapshot = JSON.stringify(room);
  now += 2999;
  const restored = restoreRoom(JSON.parse(snapshot));
  for (const token of [null, host, ...tokens]) {
    const view = state(restored, token);
    assert.equal(view.phase, 'suspense');
    assert.deepEqual(view.round, { ...untimedRound, mistake, waitMs: 1 });
    assert.deepEqual(view.players, before.players);
  }
  for (const type of ['next', 'bonus', 'reveal']) {
    assert.throws(() => act(restored, host, { type, cardId, force: true }), GameError);
  }
  now += 101;
  const shown = state(restored, host);
  assert.equal(shown.phase, 'reveal');
  assert.equal(shown.round.waitMs, undefined);
  assert.deepEqual(shown.round.mistake, mistake);
  assert.equal(shown.round.authorId, ids[0]);
  assert.equal(shown.round.prediction, ids[1]);
  assert.equal(shown.round.predictionAwarded, true);
  assert.deepEqual(shown.round.correct, [ids[1]]);
  assert.deepEqual(new Set(shown.round.bets), new Set([ids[1], ids[2]]));
  assert.deepEqual(shown.players.map(p => p.score), [0, 2, -1, 0]);
  assert.deepEqual(shown.players.map(p => p.betsUsed), [0, 1, 1, 0]);
  assert.equal(state(restored, tokens[2]).me.betsLeft, 2);
  // Successive reads and a fresh load of the original snapshot must agree.
  assert.deepEqual(state(restored).players, shown.players);
  const reloaded = restoreRoom(JSON.parse(snapshot));
  assert.deepEqual(state(reloaded).players, shown.players);
  act(reloaded, host, { type: 'bonus', cardId });
  assert.equal(state(reloaded).phase, 'bonus');
  assert.deepEqual(state(reloaded).players, shown.players);
});

test('После 45 секунд пауза отсчитывается от конца голосования, даже если телефоны спали', t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { room, host, ids, tokens, cardId, vote } = setup(4);
  vote(0, 1);
  vote(2, 1, true);
  vote(3, 1);
  const original = JSON.stringify(room);
  now += 44_999;
  const before = state(room, host);
  assert.equal(before.phase, 'vote');
  assert.equal(before.round.authorId, undefined);
  now += 1;
  for (const token of [null, host, ...tokens]) {
    const pending = state(room, token);
    assert.equal(pending.phase, 'suspense');
    assert.equal(pending.round.waitMs, 3000);
    assert.equal(pending.round.voteEndsAt, undefined);
    assert.equal(pending.round.authorId, undefined);
    assert.deepEqual(pending.players, before.players);
  }
  now += 3000;
  const shown = state(room);
  assert.equal(shown.phase, 'reveal');
  assert.equal(shown.round.authorId, ids[0]);
  assert.deepEqual(shown.players.map(p => p.score), [0, 0, -1, 0]);
  assert.deepEqual(state(restoreRoom(JSON.parse(original))), shown);
  act(room, host, { type: 'bonus', cardId });
  now += 60_000;
  assert.equal(state(room).phase, 'bonus');
  assert.equal(state(room).round.voteEndsAt, undefined);
});

test('Открытая карточка сохраняет 30 секунд и голоса, следующая даёт 45 секунд', t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { room, host, cardId, vote } = setup(3);
  room.round.voteEndsAt = now + 30_000;
  vote(1, 0, true);
  const saved = restoreRoom(JSON.parse(JSON.stringify(room)));
  now += 29_999;
  assert.equal(state(saved).phase, 'vote');
  now++;
  const result = state(saved);
  assert.equal(result.phase, 'reveal');
  assert.equal(result.players[1].score, 2);
  act(saved, host, { type: 'next', cardId });
  act(saved, host, { type: 'pick', cardId: saved.cards.find(c => !c.used).id });
  assert.equal(state(saved).round.voteEndsAt, now + 45_000);
  now += 30_000;
  assert.equal(state(saved).phase, 'vote');
  now += 15_000;
  assert.equal(state(saved).phase, 'reveal');
});

test('Карточку из старой версии раскрывает ведущий, следующая уже с таймером', t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { room, host, cardId } = setup(3);
  delete room.round.voteEndsAt;
  now += 60_000;
  assert.equal(state(room).phase, 'vote');
  act(room, host, { type: 'reveal', cardId, force: true });
  act(room, host, { type: 'next', cardId });
  act(room, host, { type: 'pick', cardId: room.cards.find(c => !c.used).id });
  assert.equal(state(room).round.voteEndsAt, now + 45_000);
  now += 45_000;
  const shown = state(room);
  assert.equal(shown.phase, 'reveal');
  assert.equal(shown.round.voted, 0);
  assert.deepEqual(shown.players.map(p => p.score), [0, 0, 0]);
});

test('Досрочное раскрытие. Учитываются только поданные голоса, опоздавшие не могут изменить итог', t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { room, host, ids, cardId, vote } = setup(6);
  vote(2, 1);
  vote(3, 1);
  assert.throws(() => act(room, host, { type: 'reveal', cardId }), GameError);
  act(room, host, { type: 'reveal', cardId, force: true });
  const pause = state(room);
  assert.equal(pause.phase, 'suspense');
  assert.deepEqual(pause.round.mistake, { playerId: ids[1], count: 2, total: 2 });
  assert.throws(() => vote(4, 0, true), GameError);
  assert.throws(() => vote(0, 0), GameError);
  now += 3100;
  const view = state(room);
  assert.equal(view.phase, 'reveal');
  assert.deepEqual(view.round.mistake, pause.round.mistake);
  assert.equal(view.round.prediction, undefined);
  assert.deepEqual(view.round.correct, []);
  assert.ok(view.players.every(p => p.score === 0 && p.betsUsed === 0));
  act(room, host, { type: 'next', cardId });
  assert.equal(state(room).phase, 'board');
  assert.equal(state(room).round, null);
});

test('Без паузы при ровно половине, одном промахе, разных ошибках или правильном большинстве', () => {
  for (const choices of [
    [0, 1, 1, 2],   // Two out of four, even with a stake on the wrong name.
    [2],            // One mistaken guess is not collective.
    [2, 3, 4, 1],   // Everyone guessed wrong, but no name has a majority.
    [0, 0, 0, 1],   // Three out of four guessed the author.
    [],             // Only the author submitted a prediction.
  ]) {
    const { room, host, cardId, vote } = setup(5);
    vote(0, 0);
    choices.forEach((choice, i) => vote(i + 1, choice, i === 1));
    act(room, host, { type: 'reveal', cardId, force: true });
    const view = state(room);
    assert.equal(view.phase, 'reveal', JSON.stringify(choices));
    assert.ok(!view.round.mistake);
    assert.equal(view.round.correct.length, choices.filter(choice => choice === 0).length);
  }
});
