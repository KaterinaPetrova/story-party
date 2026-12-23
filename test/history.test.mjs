import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createRoom, state, submitForm } from '../game.mjs';
import { hasHostedRooms, loadHostedRooms } from '../public/history.js';

function storage(values) {
  const keys = Object.keys(values);
  return {
    length: keys.length,
    key: i => keys[i],
    getItem: key => Object.hasOwn(values, key) ? values[key] : null,
  };
}

test('История ведущей восстанавливает завершённую игру по старому ключу и не возвращает имена и ответы', async () => {
  const questions = [{ title: 'Победа', prompt: 'Чем гордитесь?' }];
  const { room, token } = createRoom('ABCDE', { questions, surprises: false });
  const saved = storage({ 'year-stories/host/ABCDE': token });
  const request = (path, data) => {
    assert.equal(path, 'state');
    assert.deepEqual(data, { code: 'ABCDE', token });
    return state(room, data.token);
  };
  assert.equal(hasHostedRooms(saved), true);
  for (let i = 1; i <= 3; i++) {
    submitForm(room, { name: 'Игрок ' + i, answers: ['История ' + i], submissionId: String(i).repeat(64) });
  }
  act(room, token, { type: 'start' });
  const cardId = room.cards[0].id;
  act(room, token, { type: 'pick', cardId });
  act(room, token, { type: 'reveal', cardId, force: true });
  const summary = { code: 'ABCDE', phase: 'reveal', questions, storiesPerPlayer: 1, surprises: false, playerCount: 3 };
  assert.deepEqual(await loadHostedRooms(saved, request), [summary]);
  act(room, token, { type: 'next', cardId });
  act(room, token, { type: 'finish' });
  assert.deepEqual(await loadHostedRooms(saved, request), [{ ...summary, phase: 'finished' }]);
});

test('Сеансы игроков, неверные коды и помеченные демо не вызывают запросов', async () => {
  const saved = storage({
    'year-stories/latest-host': 'ABCDE',
    'year-stories/host-rooms': 'ABCDE,12345,DEMOO',
    'year-stories/session/ABCDE': 'player',
    'year-stories/host/12345': 'invalid',
    'year-stories/host/DEMOO': 'demo',
    'year-stories/demo/DEMOO': '1',
  });
  assert.equal(hasHostedRooms(saved), false);
  assert.deepEqual(await loadHostedRooms(saved, assert.fail), []);
});

test('Запросы ограничены, повторные коды отсеяны, временная ошибка и старое демо не мешают остальным', async () => {
  const codes = ['AAAAA', 'BBBBB', 'CCCCC', 'DDDDD', 'EEEEE', 'FFFFF', 'GGGGG'];
  const saved = storage({
    'year-stories/latest-host': 'GGGGG',
    'year-stories/host-rooms': [...codes, 'AAAAA'].join(','),
    ...Object.fromEntries(codes.map(c => ['year-stories/host/' + c, c + '-host'])),
  });
  const seen = [];
  let running = 0, peak = 0;
  const rooms = await loadHostedRooms(saved, async (path, {code}) => {
    seen.push(code);
    peak = Math.max(peak, ++running);
    await new Promise(resolve => setImmediate(resolve));
    running--;
    if (code === 'BBBBB') throw new TypeError('Нет связи');
    if (code === 'CCCCC') throw Object.assign(new Error(), { status: 404 });
    if (code === 'DDDDD') throw Object.assign(new Error(), { status: 401 });
    return {
      code, role: code === 'EEEEE' ? 'player' : 'host', demo: code === 'FFFFF', phase: 'lobby',
      players: [], questions: [{ title: 'Кадр', prompt: 'Ваше фото?', type: 'image' }],
      surprises: true, storiesPerPlayer: 1,
    };
  });
  assert.deepEqual(seen.sort(), codes);
  assert.ok(peak <= 4);
  assert.deepEqual(rooms.map(r => [r.code, r.phase]), [
    ['GGGGG', 'lobby'], ['AAAAA', 'lobby'], ['BBBBB', 'unavailable'],
  ]);
  assert.equal(rooms[0].questions[0].type, 'image');
});
