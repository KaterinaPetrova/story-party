import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createRoom, restoreRoom, state, submitForm } from '../game.mjs';
import { stage } from '../public/game.js';

const reload = room => restoreRoom(JSON.parse(JSON.stringify(room)));

// Each topic has one card. Put the author in the middle of the player list.
function setup() {
  const questions = Array.from({ length: 6 }, (_, i) => ({ title: 'Тема ' + i, prompt: 'Что случилось?' }));
  const { room, token: host } = createRoom('ABCDE', { questions, storiesPerPlayer: 1, surprises: false });
  const tokens = questions.map((_, i) => submitForm(room, {
    name: 'Игрок ' + i, submissionId: String(i).repeat(64), answers: questions.map(() => 'История ' + i),
  }));
  act(room, host, { type: 'start' });
  const ids = room.players.map(p => p.id);
  const cardId = room.cards.find(c => c.authorId === ids[2]).id;
  act(room, host, { type: 'pick', cardId });
  function vote(i, choice, bet = false) {
    act(room, tokens[i], { type: 'vote', cardId, choice: ids[choice], bet });
  }
  return { room, host, ids, cardId, vote, viewers: [null, host, ...tokens] };
}

function checkHidden(room, viewers, phase) {
  for (const token of viewers) {
    const view = state(room, token);
    assert.equal(view.phase, phase);
    assert.doesNotMatch(JSON.stringify(view), /"(ballots|votes|bets|correct|prediction)":/);
  }
}

function checkReveal(room, viewers, prediction, ballots) {
  for (const token of viewers) {
    const { phase, round } = state(room, token);
    assert.equal(phase, 'reveal');
    assert.equal(round.prediction, prediction);
    assert.deepEqual(round.ballots, ballots);
    assert.ok(!Object.hasOwn(round, 'votes'));
  }
}

test('Все видят голоса в порядке игроков, включая пропуск. У следующей карточки своя разбивка', () => {
  const { room, host, ids, cardId, vote, viewers } = setup();
  vote(4, 2, true);
  vote(3, 4);
  vote(2, 2);
  vote(5, 2);
  vote(1, 0, true);
  checkHidden(room, viewers, 'vote');
  const saved = reload(room);
  checkHidden(saved, viewers, 'vote');
  act(saved, host, { type: 'reveal', cardId, force: true });
  const expected = [
    { playerId: ids[0], choice: null, bet: false, points: 0 },
    { playerId: ids[1], choice: ids[0], bet: true, points: -1 },
    { playerId: ids[3], choice: ids[4], bet: false, points: 0 },
    { playerId: ids[4], choice: ids[2], bet: true, points: 2 },
    { playerId: ids[5], choice: ids[2], bet: false, points: 1 },
  ];
  checkReveal(saved, viewers, ids[2], expected);
  const restored = reload(saved);
  checkReveal(restored, viewers, ids[2], expected);
  act(restored, host, { type: 'next', cardId });
  checkHidden(restored, viewers, 'board');
  const nextId = restored.cards.find(c => c.authorId === ids[0]).id;
  act(restored, host, { type: 'pick', cardId: nextId });
  checkHidden(restored, viewers, 'vote');
  for (const token of viewers) {
    const { round, me } = state(restored, token);
    assert.equal(round.voted, 0);
    assert.equal(me?.vote, undefined);
    assert.ok(!me?.bet);
  }
  act(restored, host, { type: 'reveal', cardId: nextId, force: true });
  checkReveal(restored, viewers, undefined, ids.slice(1).map(playerId => ({
    playerId, choice: null, bet: false, points: 0,
  })));
});

test('При коллективном заблуждении разбивка появляется только после трёх секунд, даже после перезапуска', t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { room, host, ids, cardId, vote, viewers } = setup();
  vote(0, 1, true);
  vote(1, 2);
  vote(2, 1);
  vote(3, 1);
  vote(4, 1);
  vote(5, 2, true);
  checkHidden(room, viewers, 'vote');
  act(room, host, { type: 'reveal', cardId });
  checkHidden(room, viewers, 'suspense');
  now += 2999;
  const saved = reload(room);
  checkHidden(saved, viewers, 'suspense');
  now++;
  const expected = [
    { playerId: ids[0], choice: ids[1], bet: true, points: -1 },
    { playerId: ids[1], choice: ids[2], bet: false, points: 1 },
    { playerId: ids[3], choice: ids[1], bet: false, points: 0 },
    { playerId: ids[4], choice: ids[1], bet: false, points: 0 },
    { playerId: ids[5], choice: ids[2], bet: true, points: 2 },
  ];
  checkReveal(saved, viewers, ids[1], expected);
  checkReveal(reload(saved), viewers, ids[1], expected);
});

test('На каждом экране один ряд на игрока и отдельный прогноз автора. Вопроса после истории нет', () => {
  const { room, host, cardId, vote, viewers } = setup();
  vote(1, 0, true);
  vote(2, 2);
  vote(3, 2);
  vote(4, 2, true);
  for (const token of viewers) assert.doesNotMatch(stage(state(room, token)), /Кто за кого/);
  act(room, host, { type: 'reveal', cardId, force: true });
  for (const token of viewers) {
    const html = stage(state(room, token));
    assert.match(html, /Слово автору!<\/p>/);
    assert.doesNotMatch(html, /Что было дальше|Ничья|Ставка сыграла/i);
    const rows = html.split('<tbody>')[1].split('</tbody>')[0].match(/<tr[^>]*>[\s\S]*?<\/tr>/g);
    assert.equal(rows.length, 5);
    assert.match(rows[0], /Игрок 0[\s\S]*Пропуск[\s\S]*Без очков, 0/);
    assert.match(rows[1], /Игрок 1[\s\S]*Игрок 0[\s\S]*×2[\s\S]*Мимо, −1/);
    assert.match(rows[2], /Игрок 3[\s\S]*Игрок 2[\s\S]*Верно, \+1/);
    assert.match(rows[3], /Игрок 4[\s\S]*Игрок 2[\s\S]*×2[\s\S]*Верно, \+2/);
    const prediction = html.split('<tfoot>')[1].split('</tfoot>')[0];
    assert.match(prediction, /Автор[\s\S]*Игрок 2[\s\S]*Прогноз автора[\s\S]*Меня угадают/);
    assert.match(prediction, /Прогноз сбылся/);
    assert.doesNotMatch(prediction, /\+1/);
  }
});

test('В старой комнате без ставок числовой прогноз автора не становится голосом', () => {
  const { room, host, ids, cardId, vote, viewers } = setup();
  vote(0, 2);
  vote(1, 0);
  room.round.votes[ids[2]] = 1;
  delete room.round.bets;
  const saved = reload(room);
  checkHidden(saved, viewers, 'vote');
  act(saved, host, { type: 'reveal', cardId, force: true });
  checkReveal(reload(saved), viewers, 1, [
    { playerId: ids[0], choice: ids[2], bet: false, points: 1 },
    { playerId: ids[1], choice: ids[0], bet: false, points: 0 },
    { playerId: ids[3], choice: null, bet: false, points: 0 },
    { playerId: ids[4], choice: null, bet: false, points: 0 },
    { playerId: ids[5], choice: null, bet: false, points: 0 },
  ]);
});
