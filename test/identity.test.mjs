import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { act, createRoom, state, submitForm } from '../game.mjs';
import { board, stage } from '../public/game.js';
import { lobby, questionnaire } from '../public/preparation.js';
import { questions } from '../public/ui.js';

const demoNote = /В настоящей игре автор сейчас рассказал бы подробности/;

test('Оба кадра для поста имеют размер 1200 × 630, а ссылка ведёт на кадр без разгадки', () => {
  const file = path => readFileSync(new URL('../' + path, import.meta.url));
  const html = file('public/index.html').toString();
  for (const tag of ['og:image', 'twitter:image']) {
    const url = html.match(new RegExp(`"${tag}" content="([^"]+)"`))[1];
    assert.equal(new URL(url).pathname, '/preview.png');
  }
  for (const path of ['public/preview.png', 'docs/reveal.png']) {
    const png = file(path);
    assert.equal(png.toString('ascii', 1, 4), 'PNG');
    assert.equal(png.readUInt32BE(16), 1200);
    assert.equal(png.readUInt32BE(20), 630);
  }
});

test('На первом ходу демо догадка гостя не меняет паузу, а после раскрытия остаётся кнопка бонуса без всплывающего подарка', t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { room, token } = createRoom('ABCDE', { questions, demo: true });
  const initial = state(room, token);
  assert.match(board(initial), /Вот ты кто! · Демо/);
  assert.match(board(initial), /Откройте любую карточку/);

  const cardId = initial.cards[0].id;
  act(room, token, { type: 'pick', cardId });
  act(room, token, { type: 'reveal', cardId });
  now += 2999;
  const pause = state(room, token);
  assert.equal(pause.phase, 'suspense');
  assert.equal(pause.round.authorId, undefined);
  const html = stage(pause);
  for (const player of pause.players) {
    assert.equal(stage(pause, player.id), html);
    assert.equal(html.includes(player.name), player.id === pause.round.mistake.playerId);
  }
  assert.doesNotMatch(html, demoNote);

  now++;
  const shown = state(room, token);
  for (const choice of [undefined, shown.round.authorId, pause.round.mistake.playerId]) {
    const result = stage(shown, choice);
    assert.match(result, demoNote);
    assert.doesNotMatch(result, /Слово автору!|bonus-splash/);
    assert.match(result, /data-do="bonus"/);
  }
});

for (const type of ['text', 'image']) {
  const photo = type === 'image';
  test(`В обычной игре различаются текст и фото на экранах ведущего, автора и друзей (${type})`, () => {
    const topic = { type, title: 'На память', prompt: 'Что осталось от поездки?' };
    const { room, token: host } = createRoom('ABCDE', { questions: [topic] });
    assert.match(lobby(state(room, host)), /Сбор ответов/);
    assert.match(questionnaire(state(room)), /Ваши ответы/);
    const tokens = ['Тимур', 'Лена', 'Ира'].map((name, i) => submitForm(room, {
      name, submissionId: String(i).repeat(64), answers: [photo ? 'mock-photo' : 'Кружка'],
    }, (_, value) => Buffer.from(value)));
    act(room, host, { type: 'start' });
    const cardId = room.cards.find(card => card.surprise).id;
    act(room, host, { type: 'pick', cardId });
    for (const viewer of [host, null]) {
      assert.match(stage(state(room, viewer)), photo ? /Чьё фото\?/ : /Кто это написал\?/);
    }
    for (const token of tokens) {
      const view = state(room, token);
      if (view.me.isAuthor) assert.match(stage(view), photo ? /Это ваше фото!/ : /Это ваш ответ!/);
      else assert.match(stage(view), photo ? /Кто прислал фото\?/ : /Кто это написал\?/);
    }
    act(room, host, { type: 'reveal', cardId, force: true });
    for (const viewer of [host, null, ...tokens]) {
      const result = stage(state(room, viewer));
      assert.match(result, /Слово автору!/);
      assert.match(result, /bonus-splash/);
      assert.doesNotMatch(result, demoNote);
    }
    act(room, host, { type: 'next', cardId });
    act(room, host, { type: 'balance' });
    assert.match(board(state(room, host)), /Последние карточки/);
  });
}
