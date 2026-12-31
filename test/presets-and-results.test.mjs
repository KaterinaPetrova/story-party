import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoom, state, submitForm, act } from '../game.mjs';
import { classicYearQuestions, presets, presetCards } from '../public/ui.js';
import { hostedRoomRow, matchPreset } from '../public/history.js';
import { stage } from '../public/game.js';

test('Пять наборов на главной создают независимые комнаты с бонусами и распознаются после сохранения', () => {
  const home = presetCards();
  assert.equal((home.match(/data-do="create"/g) ?? []).length, 5);
  assert.match(home, /18\+/);
  assert.doesNotMatch(home, /Оушена/);
  assert.deepEqual(presets.map(({id,topics}) => [id,topics.length]), [['meet',6],['friends',6],['year',9],['dance',3],['fast',3]]);
  for (const set of presets) {
    assert.ok(home.includes('data-value="'+set.id+'"') && home.includes(set.title));
    assert.equal(new Set(set.topics.map(q => q.title)).size, set.topics.length);
    const questions = set.topics.map(({title,prompt,type='text'}) => ({title,prompt,type}));
    const { room, token } = createRoom('ABCDE', { questions });
    assert.equal(room.questions.filter(q => q.type === 'image').length, set.id === 'year' ? 1 : 0);
    assert.equal(room.surprises, true);
    assert.equal(room.storiesPerPlayer, set.topics.length);
    const saved = state(room, token);
    assert.equal(matchPreset(saved.questions), set);
    assert.match(hostedRoomRow({...saved,playerCount:0}), /Сбор ответов/);
    assert.match(hostedRoomRow({...saved,playerCount:0}), /Повторить вопросы/);
    const copy = createRoom('EFGHI', { questions:saved.questions });
    assert.notEqual(copy.token, token);
    assert.deepEqual(copy.room.players, []);
    copy.room.questions[0].prompt = 'Иначе?';
    assert.equal(matchPreset(copy.room.questions), undefined);
    assert.equal(matchPreset(room.questions), set);
  }
});

test('История показывает итоги, правильно обрабатывает название пользовательской темы', () => {
  // Rooms created with the ten classic topics keep their name and are repeated as a copy.
  const classic = classicYearQuestions.map(({title,prompt,type='text'}) => ({title,prompt,type}));
  assert.equal(matchPreset(classic).title, 'Новый год');
  assert.equal(matchPreset(classic).id, undefined);
  assert.match(hostedRoomRow({code:'ABCDG',playerCount:6,phase:'lobby',questions:classic}), /<b>Новый год<\/b>/);
  const row = hostedRoomRow({code:'ABCDF',playerCount:5,phase:'finished',questions:[{title:'<b>Мой набор</b>',prompt:'Привет?'}]});
  assert.match(row, /&lt;b&gt;Мой набор&lt;\/b&gt;/);
  assert.match(row, /Завершена · 1 вопрос · 5 игроков/);
  assert.match(row, /href="\/host\/ABCDF">Итоги/);
  assert.doesNotMatch(hostedRoomRow({code:'ABCDF',phase:'unavailable',questions:[]}), /Повторить вопросы/);
});

test('Итог своего голоса виден до истории только на телефоне после раскрытия. Ставки, ошибки и пропуски', () => {
  const questions = presets[0].topics;
  const {room,token:host} = createRoom('ABCDE',{questions, storiesPerPlayer:1});
  const names = ['Катя','Аня','Лена','Женя','<Юля>','Маша'];
  const tokens = names.map((name,i)=>submitForm(room,{name,submissionId:String(i).repeat(64),answers:questions.map(()=> 'Моя история')}));
  act(room,host,{type:'start'});
  const ids = room.players.map(p=>p.id);
  const cardId = room.cards.find(c=>c.authorId===ids[0]).id;
  act(room,host,{type:'pick',cardId});
  for (const [i,choice] of [0,0,1,0,5].entries()) act(room,tokens[i],{type:'vote',choice:ids[choice],bet:i===1||i===2,cardId});
  const show = token => stage(state(room,token));
  for (const token of [null,host,...tokens]) assert.doesNotMatch(show(token), /my-result|picked-by/);
  act(room,host,{type:'reveal',force:true,cardId});
  for (const who of [null,host]) assert.doesNotMatch(show(who), /my-result|picked-by/);
  const top = i=>show(tokens[i]).split('<div class="spread">')[0];
  assert.match(top(0), /Прогноз сбылся!.*Прогноз на счёт не влияет/);
  assert.match(top(1), /Вы угадали!.*Катя · Ставка ×2.*<b>\+2/);
  assert.match(top(2), /В этот раз мимо.*Аня.*Катя · Ставка ×2.*<b>−1/);
  assert.match(top(3), /Вы угадали!.*<b>\+1/);
  assert.match(top(4), /В этот раз мимо.*<b>0/);
  assert.match(top(5), /Вы пропустили ход.*<b>0/);
  assert.match(top(0), /<p class="picked-by">Вас выбрали — Аня, Женя<\/p>/);
  assert.match(top(1), /<p class="picked-by">Вас выбрали — Лена<\/p>/);
  assert.match(top(5), /<p class="picked-by">Вас выбрали — &lt;Юля&gt;<\/p>/);
  for (const i of [2,3,4]) assert.doesNotMatch(top(i), /picked-by/);
});
