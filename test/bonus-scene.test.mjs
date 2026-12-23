import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createRoom, state, submitForm } from '../game.mjs';
import { stage } from '../public/game.js';
import { facts } from '../facts.mjs';

function setup(bonus = true) {
  const names = ['Катя', 'Анна', 'Миша', 'Ян'];
  const questions = names.map(name => ({ title: name, prompt: 'Что запомнилось?' }));
  const { room, token: host } = createRoom('ABCDE', { questions, storiesPerPlayer: 1 });
  const tokens = names.map((name, i) => submitForm(room, {
    name, submissionId: String(i).repeat(64), answers: names.map(() => 'История'),
  }));
  act(room, host, { type: 'start' });
  // Катя opens Анна's card, so the turn and the author are always different.
  const card = room.cards.find(c => c.authorId === room.players[1].id);
  if (bonus) card.surprise = facts[0];
  else delete card.surprise;
  const send = (token, type, choice) => act(room, token, { type, choice, cardId: card.id });
  send(tokens[0], 'pick');
  return {
    host, tokens, send, all: [host, null, ...tokens],
    show: token => stage(state(room, token)),
    vote: choices => choices.forEach((choice, i) => send(tokens[i], 'vote', room.players[choice].id)),
  };
}

test('Бонус объявляется при раскрытии автора, только на выбранных карточках и после паузы', t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  for (const bonus of [true, false]) {
    const { host, tokens, send, all, show, vote } = setup(bonus);
    vote([2, 2, 1, 2]);
    for (const token of all) assert.doesNotMatch(show(token), /bonus-splash|Бонусный вопрос/);
    send(host, 'reveal');
    now += 2999;
    for (const token of all) assert.doesNotMatch(show(token), /bonus-splash|Бонусный вопрос/);
    now++;
    for (const token of all) {
      const html = show(token);
      assert.equal(html.includes('bonus-splash'), bonus);
      assert.equal(html.includes('Бонусный вопрос!'), bonus);
      assert.equal(html.includes('data-do="bonus"'), bonus && token === host);
      if (bonus) assert.match(html, token === tokens[0] ? /Отвечаете вы/ : /Отвечает Катя/);
      assert.ok(!html.includes(facts[0].question));
    }
  }
});

test('Варианты бонуса видны всем. Выбор доступен только на телефоне того, чей ход', () => {
  for (const choice of [0, facts[0].correct, null]) {
    const { host, tokens, send, all, show, vote } = setup();
    vote([1, 1, 1, 1]);
    send(host, 'reveal');
    send(host, 'bonus');
    for (const token of all) {
      const html = show(token);
      assert.equal((html.match(/data-do="guess"/g) ?? []).length, token === tokens[0] ? 3 : 0);
      for (const option of facts[0].options) assert.ok(html.includes(option));
      assert.doesNotMatch(html, /Верный ответ|option right|option miss|bonus-splash/);
    }
    send(choice === null ? host : tokens[0], 'guess', choice);
    for (const token of all) {
      const html = show(token);
      assert.doesNotMatch(html, /data-do="guess"/);
      for (const option of facts[0].options) assert.ok(html.includes(option));
      assert.match(html, /option right[\s\S]*Верный ответ/);
      assert.equal(html.includes('option miss'), choice !== null && choice !== facts[0].correct);
      assert.equal(html.includes(token === tokens[0] ? 'Ваш выбор' : 'Выбор игрока'), choice !== null);
    }
  }
});
