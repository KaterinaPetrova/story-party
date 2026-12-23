import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createRoom, restoreRoom, state, submitForm } from '../game.mjs';
import { awards } from '../awards.mjs';
import { facts } from '../facts.mjs';
import { final, stage } from '../public/game.js';

const reload = room => restoreRoom(JSON.parse(JSON.stringify(room)));
const oracle = room => awards(room).find(a => a.kind === 'oracle');

// One card per topic guarantees that player 0 is the author and the picker.
function setup(n = 6) {
  const questions = Array.from({ length: n }, (_, i) => ({ title: 'Тема ' + i, prompt: 'Что случилось?' }));
  const { room, token: host } = createRoom('ABCDE', { questions, storiesPerPlayer: 1, surprises: false });
  const tokens = questions.map((_, i) => submitForm(room, {
    name: 'Игрок ' + i, submissionId: String(i).repeat(64), answers: questions.map(() => 'История'),
  }));
  act(room, host, { type: 'start' });
  const ids = room.players.map(p => p.id);
  const card = room.cards.find(c => c.authorId === ids[0]);
  const cardId = card.id;
  act(room, host, { type: 'pick', cardId });
  function vote(i, choice, bet = false) {
    act(room, tokens[i], { type: 'vote', cardId, choice, bet });
  }
  function guesses(choices, bettor) {
    choices.forEach((choice, i) => vote(i + 1, ids[choice], bettor === i + 1));
  }
  return { room, host, tokens, ids, card, cardId, vote, guesses };
}

test('Точный прогноз на себя даёт номинацию без очков. Автор может заработать очко за новость в свой ход', () => {
  const { room, host, tokens, ids, card, cardId, vote, guesses } = setup();
  card.surprise = facts[0];
  for (const invalid of [0, 2, 'unknown', null]) {
    assert.throws(() => vote(0, invalid), { status: 400 });
  }
  for (const id of [ids[0], ids[1]]) assert.throws(() => vote(0, id, true), { status: 400 });
  assert.equal(state(room, tokens[0]).me.betsLeft, 3);
  assert.equal(state(room).round.voted, 0);
  vote(0, ids[0]);
  guesses([0, 0, 0, 1, 1]);
  const saved = reload(room);
  assert.equal(state(saved, tokens[0]).me.vote, ids[0]);
  assert.throws(() => act(saved, tokens[0], { type: 'vote', cardId, choice: ids[1] }), { status: 409 });
  act(saved, host, { type: 'reveal', cardId });
  const { round, players } = state(saved);
  assert.equal(round.prediction, ids[0]);
  assert.equal(round.predictionAwarded, true);
  assert.deepEqual(round.correct, ids.slice(1, 4));
  assert.deepEqual(players.map(p => p.score), [0, 1, 1, 1, 0, 0]);
  assert.deepEqual(players.map(p => p.correctGuesses), [0, 1, 1, 1, 0, 0]);
  assert.deepEqual(oracle(saved), { kind: 'oracle', ids: [ids[0]], value: 1 });
  assert.deepEqual(awards(saved).find(a => a.kind === 'detective').ids, ids.slice(1, 4));
  act(saved, host, { type: 'bonus', cardId });
  act(saved, tokens[0], { type: 'guess', cardId, choice: facts[0].correct });
  const author = state(saved).players[0];
  assert.deepEqual([author.score, author.predictionScore, author.bonusScore, author.correctGuesses], [1, 0, 1, 0]);
  act(saved, host, { type: 'next', cardId });
  assert.deepEqual(state(reload(saved)).players[0], author);
});

test('Точный прогноз на друга учитывается для номинации без очков. Ставка даёт один голос', () => {
  for (const [choices, won, tie] of [
    [[0, 1, 1, 5, 4], true, false],  // Player 1 bets on the author, still a single vote.
    [[0, 1, 1, 0, 0], false, false], // The most popular wrong guess loses to the author.
    [[0, 1, 1, 0, 4], false, true],  // The prediction must not break a 2–2 tie.
    [[2, 1, 4, 5, 3], false, true],  // All five names tie.
    [[], false, false],
  ]) {
    const { room, host, ids, cardId, vote, guesses } = setup();
    vote(0, ids[1]);
    guesses(choices, 1);
    act(room, host, { type: 'reveal', cardId, force: true });
    const { phase, round, players } = state(room);
    assert.equal(phase, 'reveal');
    assert.equal(round.prediction, ids[1]);
    assert.equal(round.predictionAwarded, won);
    assert.equal(Boolean(round.predictionTie), tie);
    assert.equal(players[0].score, 0);
    assert.equal(players[0].predictionScore, 0);
    assert.equal(players[0].correctGuesses, 0);
    if (won) assert.deepEqual(players.map(p => p.score), [0, 2, 0, 0, 0, 0]);
    assert.equal(Boolean(oracle(room)), won);
  }
});

test('При счёте 3–2–1 за автора, Катю и Лёшу сбывается только «Меня угадают»', () => {
  for (const candidate of [0, 1, 2]) {
    const { room, host, ids, tokens, cardId, vote, guesses } = setup(7);
    room.players[1].name = 'Катя';
    room.players[2].name = 'Лёша';
    vote(0, ids[candidate]);
    guesses([0, 0, 0, 1, 1, 2]);
    act(room, host, { type: 'reveal', cardId });
    const view = state(room, tokens[0]);
    assert.equal(view.round.predictionAwarded, candidate === 0);
    assert.equal(view.round.correct.length, 3);
    assert.equal(view.players[0].score, 0);
    const forecast = stage(view).split('<tfoot>')[1].split('</tfoot>')[0];
    assert.match(forecast, candidate === 0 ? /Прогноз сбылся/ : /Прогноз не сбылся/);
    assert.doesNotMatch(forecast, /\+1|Мимо, 0/);
    assert.match(forecast, /Игрок 0 \(3 из 6\)/);
    act(room, host, { type: 'next', cardId });
    act(room, host, { type: 'finish' });
    const results = final(state(room, host), false);
    assert.doesNotMatch(results, /Прогнозы \+/);
  }
});

test('На фото и в истории только автор может выбрать себя или назвать друга', () => {
  for (const type of ['text', 'image']) {
    const { room, host, ids, tokens, card, cardId, vote, guesses } = setup();
    room.questions[card.q].type = type;
    const author = () => stage(state(room, tokens[0]));
    assert.match(author(), /Меня угадают/);
    assert.match(author(), /Выберут другого/);
    assert.doesNotMatch(author(), /id="bet"|сколько человек|class="numbers"|Получите \+1/);
    for (const token of [null, host, tokens[1]]) {
      assert.doesNotMatch(stage(state(room, token)), /Меня угадают|Выберут другого|Подставь друга/);
    }
    vote(0, ids[1]);
    assert.match(author(), /Ваш прогноз — Игрок 1/);
    guesses([0, 1, 1, 0, 4]);
    act(room, host, { type: 'reveal', cardId });
    assert.doesNotMatch(author(), /ничья|Для \+1 нужен один лидер/i);
    assert.match(author(), /Игрок 0 и Игрок 1 делят первое место — по 2 голоса/);
    assert.match(stage(state(room, host)), /<tfoot>[\s\S]*Автор[\s\S]*Прогноз[\s\S]*Игрок 1/);
  }
});

test('Пропущенный прогноз не приносит очка, даже если автора узнали все', () => {
  const { room, host, cardId, guesses } = setup();
  guesses([0, 0, 0, 0, 0]);
  act(room, host, { type: 'reveal', cardId, force: true });
  const { round, players } = state(room);
  assert.equal(round.prediction, undefined);
  assert.ok(!round.predictionAwarded);
  assert.equal(players[0].score, 0);
  assert.equal(players[0].predictionScore, 0);
  assert.equal(oracle(room), undefined);
});

test('При коллективном заблуждении прогноз скрыт до конца паузы и учитывается для номинации ровно раз', t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { room, host, ids, tokens, cardId, vote, guesses } = setup();
  vote(0, ids[1]);
  guesses([0, 1, 1, 1, 0]);
  function checkHidden(saved, phase) {
    for (const token of [null, host, ...tokens]) {
      const view = state(saved, token);
      assert.equal(view.phase, phase);
      for (const key of ['prediction', 'predictionAwarded', 'predictionTie']) {
        assert.ok(!Object.hasOwn(view.round, key));
      }
      assert.ok(view.players.every(p => p.score === 0 && !('predictionScore' in p) && !('correctGuesses' in p)));
    }
  }
  checkHidden(room, 'vote');
  act(room, host, { type: 'reveal', cardId });
  const saved = reload(room);
  checkHidden(saved, 'suspense');
  now += 3100;
  const shown = state(saved);
  assert.deepEqual(shown.round.mistake, { playerId: ids[1], count: 3, total: 5 });
  assert.equal(shown.round.predictionAwarded, true);
  assert.equal(shown.players[0].predictionScore, 0);
  assert.deepEqual(shown.players.map(p => p.score), [0, 1, 0, 0, 0, 1]);
  const after = reload(saved);
  assert.throws(() => act(after, host, { type: 'reveal', cardId }), { status: 409 });
  assert.deepEqual(state(after).players, shown.players);
  assert.deepEqual(oracle(after), { kind: 'oracle', ids: [ids[0]], value: 1 });
});

test('В сохранённой партии старые очки за прогноз остаются в счёте, новые прогнозы его не меняют', () => {
  const { room, host, ids, cardId, vote, guesses } = setup();
  Object.assign(room.players[0], { score: 6, predictionScore: 2, bonusScore: 1, betsUsed: 1, betsWon: 1 });
  vote(0, ids[1]);
  guesses([0, 1, 1, 5, 4], 1);
  const saved = reload(room);
  act(saved, host, { type: 'reveal', cardId });
  assert.equal(state(saved).round.predictionAwarded, true);
  act(saved, host, { type: 'next', cardId });
  act(saved, host, { type: 'finish' });
  const { players } = state(reload(saved));
  const author = players[0];
  assert.deepEqual([author.score, author.predictionScore, author.bonusScore, author.correctGuesses], [6, 2, 1, 2]);
  assert.deepEqual([players[1].score, players[1].correctGuesses], [2, 1]);
});

test('Сохранённые числовые прогнозы, включая ноль, дают только номинацию за точность', () => {
  for (const [prediction, guessesByPlayer, exact] of [
    [0, [2, 1], true], [2, [0, 0], true], [1, [0, 0], false],
  ]) {
    const { room, host, ids, tokens, cardId, guesses } = setup();
    room.round.votes[ids[0]] = prediction;
    guesses(guessesByPlayer);
    const saved = reload(room);
    assert.equal(state(saved, tokens[0]).me.vote, prediction);
    act(saved, host, { type: 'reveal', cardId, force: true });
    const result = reload(saved);
    const { round, players } = state(result);
    assert.equal(round.prediction, prediction);
    assert.ok(!round.predictionAwarded);
    assert.equal(players[0].score, 0);
    assert.equal(players[0].predictionScore, 0);
    assert.equal(players[0].correctGuesses, 0);
    assert.equal(Boolean(oracle(result)), exact);
  }
});
