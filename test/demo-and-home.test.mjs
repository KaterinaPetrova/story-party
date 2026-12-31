import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRoom, state, act } from '../game.mjs';
import { questions, presets, rules } from '../public/ui.js';
import { stage, final } from '../public/game.js';

test('В демо гость сам выбирает имя и видит, угадал ли он автора', t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const topics = questions.map(({ title, prompt }) => ({ title, prompt, type: 'text' }));
  const { room, token } = createRoom('ABCDE', { questions: topics, demo: true });
  const cardId = state(room, token).cards.find(c => !c.used).id;
  act(room, token, { type: 'pick', cardId });
  const voting = state(room, token);
  const html = stage(voting);
  assert.match(html, /role="timer"/);
  assert.match(rules, /30 секунд/);
  assert.equal((html.match(/data-do="demoVote"/g) ?? []).length, voting.players.length);
  assert.match(html, /Угадайте сами/);
  assert.match(html, /Раскрыть без догадки/);
  assert.doesNotMatch(html, /голосуют автоматически/);

  act(room, token, { type: 'reveal', cardId });
  now += 3100;
  const shown = state(room, token);
  assert.equal(shown.phase, 'reveal');
  assert.doesNotMatch(stage(shown), /role="timer"/);
  const author = shown.round.authorId;
  const other = shown.players.find(p => p.id !== author).id;
  assert.match(stage(shown, author), /Вы угадали!/);
  assert.match(stage(shown, other), /В этот раз мимо[\s\S]*Ваш выбор — /);
  assert.doesNotMatch(stage(shown), /Вы угадали!|В этот раз мимо/);
});

test('Бонусы по умолчанию включены только в «Новом годе», на главной есть шаги и заметное демо', () => {
  assert.deepEqual(presets.filter(set => set.bonus).map(set => set.id), ['year']);
  const home = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.equal((home.match(/data-do="demo"/g) ?? []).length, 1);
  assert.match(home, /class="btn yellow demo-cta" data-do="demo"/);
  assert.equal((home.match(/<li><strong>/g) ?? []).length, 3);
  assert.doesNotMatch(home, /20–40 минут/);
  assert.equal((rules.split('<details')[0].match(/<li>/g) ?? []).length, 4);
  assert.match(rules, /Открывать всё поле не нужно/);
});

test('Пока номинации не вручены, на финальном экране нет кнопки «На главную»', () => {
  const players = [{ id: 'a', name: 'Аня', score: 2 }, { id: 'b', name: 'Боря', score: 1 }, { id: 'c', name: 'Вера', score: 0 }];
  const base = { code: 'ABCDE', role: 'player', me: { id: 'a' }, players, cards: [{ used: true }, { used: false }], questions: [{ title: 'Тема', prompt: 'Вопрос?' }] };
  const award = { kind: 'detective', value: 2, ids: ['a'] };
  const pending = final({ ...base, finish: { extra: 1, attempts: [1], ceremony: { step: 0, total: 1, awards: [award] } } }, false);
  assert.doesNotMatch(pending, /На главную/);
  assert.match(pending, /Дальше — номинации вечера/);
  const done = final({ ...base, finish: { extra: 0, attempts: [1], ceremony: { step: 2, total: 1, awards: [award] } } }, false);
  assert.match(done, /На главную/);
});
