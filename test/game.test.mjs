import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createRoom, form, joinRoom, restoreRoom, state } from '../game.mjs';
import { facts, previousFacts } from '../facts.mjs';

const questions = Array.from({ length: 10 }, (_, q) => ({
  title: 'Тема ' + q, prompt: 'Вопрос ' + q,
}));
const settings = { questions: questions.slice(0, 3) };

function setup(count, numTopics, storiesPerPlayer, surprises = true) {
  const { room, token } = createRoom('ABCDE', {
    questions: questions.slice(0, numTopics), storiesPerPlayer, surprises,
  });
  const tokens = [];
  for (let i = 0; i < count; i++) tokens.push(joinRoom(room, { name: 'Игрок ' + i }));
  tokens.forEach((value, i) => act(room, value, {
    type: 'answers', answers: room.questions.map((_, q) => `История ${i}.${q}`), ready: true,
  }));
  act(room, token, { type: 'start' });
  return { room, tokens, host: token };
}

test('Валидация настроек, имён и анкет, сохранение черновика', () => {
  for (const bad of [
    { questions: [] }, { questions: [null] }, { questions: [...questions, ...questions] },
    { questions: [{ title: ' ', prompt: '?' }] },
    { storiesPerPlayer: 0 }, { storiesPerPlayer: 4 }, { storiesPerPlayer: 1.5 },
  ]) assert.throws(() => createRoom('ABCDE', { ...settings, ...bad }), { status: 400 });

  const { room, token } = createRoom('ABCDE', settings);
  const admin = state(room, token);
  assert.equal(admin.role, 'host');
  assert.equal(admin.me, null);
  assert.equal(admin.turnId, null);
  assert.deepEqual(admin.players, []);
  assert.equal(state(room).role, 'screen');
  assert.throws(() => act(room, token, { type: 'answers', answers: ['x'], ready: false }), { status: 403 });
  assert.throws(() => act(room, null, { type: 'start' }), { status: 401 });
  for (const name of [' ', 'x'.repeat(21)]) assert.throws(() => joinRoom(room, { name }), { status: 400 });
  const guest = joinRoom(room, { name: 'Ева' });
  assert.equal(state(room, guest).role, 'player');
  assert.throws(() => joinRoom(room, { name: ' еВА  ' }), { status: 409 });
  assert.throws(() => act(room, guest, { type: 'start' }), { status: 403 });
  assert.throws(() => act(room, token, { type: 'start' }), { status: 409 });
  act(room, guest, { type: 'answers', answers: ['  Август  '], ready: false });
  assert.deepEqual(state(room, guest).me.answers, ['Август', '', '']);
  assert.ok(!JSON.stringify(state(room, token)).includes('Август'));
  assert.ok(!JSON.stringify(state(room)).includes('Август'));
  for (const answers of [['а', 'б'], ['а', ' ', 'б'], ['а', 0, 'б'], ['x'.repeat(161), 'а', 'б']]) {
    assert.throws(() => act(room, guest, { type: 'answers', answers, ready: true }), { status: 400 });
  }
  assert.deepEqual(state(room, guest).me.answers, ['Август', '', '']);
  joinRoom(room, { name: 'Миша' });
  assert.throws(() => act(room, token, { type: 'start' }), { status: 409 });
  const playerId = state(room, guest).me.id;
  assert.throws(() => act(room, guest, { type: 'remove', playerId }), { status: 403 });
  act(room, token, { type: 'remove', playerId });
  assert.throws(() => state(room, guest), { status: 401 });
  assert.throws(() => act(room, guest, { type: 'answers' }), { status: 401 });
  assert.ok(joinRoom(room, { name: 'Ева' }));
  while (room.players.length < 16) joinRoom(room, { name: String(room.players.length) });
  assert.throws(() => joinRoom(room, { name: 'Лишний' }), { status: 409 });
});

test('Для вопросов и анкет нужен видимый текст. Поддерживаются эмодзи и переносы строк', () => {
  const hidden = '\u200b\u2060\u200d';
  const { room } = createRoom('ABCDE', settings);
  assert.throws(() => createRoom('ABCDE', { questions: [{ title: 'Год', prompt: hidden }] }), { status: 400 });
  for (const name of [hidden, 'Са\x00ша', '\u202eСаша', '\ud800']) {
    assert.throws(() => joinRoom(room, { name }), { status: 400 });
  }
  joinRoom(room, { name: 'Саша' });
  assert.throws(() => joinRoom(room, { name: 'Са\u200bша' }), { status: 409 });
  const token = joinRoom(room, { name: 'Катя 👩‍💻' });
  const answers = ['Первый раз\nна лыжах', '👩‍💻', 'Привет!'];
  assert.throws(() => act(room, token, { type: 'answers', answers: [hidden, 'а', 'б'], ready: true }), { status: 400 });
  act(room, token, { type: 'answers', answers, ready: true });
  assert.deepEqual(room.players[1].answers, answers);
});

test('Каждому достаётся одинаковое число разных тем, размер рядов различается максимум на одну карту', () => {
  for (const n of [3, 6, 16]) {
    for (let topics = 1; topics <= 10; topics++) {
      for (let quota = 1; quota <= topics; quota++) {
        const { room } = setup(n, topics, quota);
        assert.equal(room.cards.length, n * quota);
        assert.equal(state(room).storiesPerPlayer, quota);
        const bonuses = room.cards.filter(c => c.surprise);
        assert.equal(bonuses.length, Math.min(facts.length, Math.max(1, Math.round(n * quota / 5))));
        assert.equal(new Set(bonuses.map(c => c.surprise.question)).size, bonuses.length);
        for (const player of room.players) {
          const cards = room.cards.filter(c => c.authorId === player.id);
          assert.equal(cards.length, quota);
          assert.equal(new Set(cards.map(c => c.q)).size, quota);
        }
        const sizes = room.questions.map((_, q) => room.cards.filter(c => c.q === q).length);
        assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1);
      }
    }
  }
});

test('Полная партия с одновременным голосованием, личными прогнозами и равными возможностями', () => {
  const { room, tokens, host } = setup(6, 3, 2);
  assert.throws(() => joinRoom(room, { name: 'Поздний' }), { status: 409 });
  assert.throws(() => act(room, tokens[0], { type: 'answers' }), { status: 409 });
  const { cards, players } = state(room);
  let surprises = 0;
  cards.forEach(({ id: cardId, q }, i) => {
    const turn = i % tokens.length;
    const pick = { type: 'pick', cardId };
    assert.equal(state(room).turnId, players[turn].id);
    assert.throws(() => act(room, tokens[turn === 1 ? 2 : 1], pick), { status: 403 });
    if (i) assert.throws(() => act(room, host, { type: 'pick', cardId: cards[i - 1].id }), { status: 409 });
    act(room, tokens[turn], pick);
    const shared = state(room);
    assert.equal(shared.me, null);
    assert.deepEqual(state(room, host), { ...shared, role: 'host', voteSeconds: 45 });
    assert.equal(shared.phase, 'vote');
    const author = tokens.findIndex(token => state(room, token).me.isAuthor);
    assert.deepEqual(shared.round, { cardId, q, answer: `История ${author}.${q}`, voted: 0, voteEndsAt: room.round.voteEndsAt });
    for (const p of shared.players) assert.deepEqual(Object.keys(p).sort(), ['bonusScore', 'id', 'name', 'ready', 'score']);
    for (const c of shared.cards) assert.deepEqual(Object.keys(c).sort(), ['id', 'q', 'used']);
    const vote = { type: 'vote', cardId };
    assert.throws(() => act(room, host, { ...vote, choice: players[author].id }), { status: 403 });
    const reveal = { type: 'reveal', cardId };
    assert.throws(() => act(room, host, reveal), { status: 409 });
    tokens.forEach((token, index) => {
      const invalid = index === author ? 0 : players[index].id;
      assert.throws(() => act(room, token, { ...vote, choice: invalid }), { status: 400 });
      const choice = players[author].id;
      act(room, token, { ...vote, choice });
      assert.equal(state(room, token).me.vote, choice);
      assert.throws(() => act(room, token, { ...vote, choice }), { status: 409 });
    });
    assert.deepEqual(state(room).round, { ...shared.round, voted: tokens.length });
    assert.throws(() => act(room, tokens[1], reveal), { status: 403 });
    act(room, host, reveal);
    const { round } = state(room);
    assert.equal(round.authorId, players[author].id);
    assert.equal(round.correct.length, players.length - 1);
    assert.equal(round.prediction, players[author].id);
    assert.equal(round.predictionAwarded, true);
    assert.ok(!round.correct.includes(players[author].id));
    if (round.surprise) surprises++;
    assert.throws(() => act(room, host, reveal), { status: 409 });
    assert.throws(() => act(room, host, { type: 'next', cardId: 'old' }), { status: 409 });
    act(room, host, { type: 'next', cardId });
  });
  assert.equal(surprises, Math.min(facts.length, 2));
  assert.equal(state(room).phase, 'finished');
  assert.equal(state(room).round, null);
  assert.deepEqual(state(room).players.map(p => p.score), Array(6).fill(10));
  assert.deepEqual(state(room).players.map(p => p.correctGuesses), Array(6).fill(10));
  assert.deepEqual(state(room).players.map(p => p.predictionScore), Array(6).fill(0));
  assert.deepEqual(state(room).players.map(p => p.bonusScore), Array(6).fill(0));
});

test('Свойство force, ошибки, пропуски и ход ведущего за отсутствующего игрока', () => {
  const { room, tokens, host } = setup(3, 1, 1, false);
  const [guest] = tokens;
  const [a, b] = room.cards;
  act(room, host, { type: 'pick', cardId: a.id });
  const authorIndex = room.players.findIndex(p => p.id === a.authorId);
  const wrong = room.players[(authorIndex + 1) % 3];
  const right = room.players[(authorIndex + 2) % 3];
  const vote = { type: 'vote', cardId: a.id };
  for (const choice of [-1, 3, 1.5, '0', null]) {
    assert.throws(() => act(room, tokens[authorIndex], { ...vote, choice }), { status: 400 });
  }
  act(room, tokens[(authorIndex + 1) % 3], { ...vote, choice: right.id });
  act(room, tokens[(authorIndex + 2) % 3], { ...vote, choice: a.authorId });
  const force = { type: 'reveal', cardId: a.id, force: true };
  assert.throws(() => act(room, guest, force), { status: 403 });
  act(room, host, force);
  assert.deepEqual(state(room).round.correct, [right.id]);
  assert.equal(right.score, 1);
  assert.equal(wrong.score, 0);
  assert.equal(state(room).round.prediction, undefined);
  assert.equal(state(room).round.surprise, undefined);
  assert.throws(() => act(room, host, { type: 'bonus', cardId: a.id }), { status: 409 });
  act(room, host, { type: 'next', cardId: a.id });
  act(room, host, { type: 'pick', cardId: b.id });
  assert.throws(() => act(room, host, force), { status: 409 });
  act(room, host, { ...force, cardId: b.id });
  act(room, host, { type: 'next', cardId: b.id });
  assert.throws(() => act(room, guest, { type: 'finish' }), { status: 403 });
  act(room, host, { type: 'finish' });
  assert.equal(state(room).phase, 'finished');
});

test('Бонусный вопрос виден после открытия. За верный выбор в свой ход начисляется одно очко', () => {
  const { room, host, tokens: [, guest, other] } = setup(3, 1, 1);
  const firstId = room.cards.find(card => !card.surprise).id;
  const { id: cardId, surprise } = room.cards.find(card => card.surprise);
  act(room, host, { type: 'pick', cardId: firstId });
  act(room, host, { type: 'reveal', cardId: firstId, force: true });
  act(room, host, { type: 'next', cardId: firstId });
  act(room, guest, { type: 'pick', cardId });
  const bonus = { type: 'bonus', cardId };
  const guess = { type: 'guess', cardId, choice: surprise.correct };
  assert.throws(() => act(room, host, bonus), { status: 409 });
  act(room, host, { type: 'reveal', cardId, force: true });
  const reveal = state(room);
  assert.equal(reveal.round.surprise, true);
  assert.equal(reveal.round.quiz, undefined);
  assert.throws(() => act(room, host, guess), { status: 409 });
  assert.throws(() => act(room, guest, bonus), { status: 403 });
  assert.throws(() => act(room, host, { ...bonus, cardId: firstId }), { status: 409 });
  act(room, host, bonus);
  for (const token of [null, host, guest, other]) {
    const snapshot = state(room, token);
    assert.equal(snapshot.phase, 'bonus');
    assert.deepEqual(snapshot.round, {
      ...reveal.round, quiz: { question: surprise.question, options: surprise.options },
    });
  }
  assert.throws(() => act(room, other, guess), { status: 403 });
  assert.throws(() => act(room, host, guess), { status: 403 });
  for (const actor of [host, guest]) {
    assert.throws(() => act(room, actor, { type: 'demoGuess', cardId }), { status: 403 });
  }
  assert.throws(() => act(room, guest, { ...guess, choice: null }), { status: 403 });
  assert.throws(() => act(room, guest, { ...guess, cardId: firstId }), { status: 409 });
  for (const choice of [undefined, -1, 1.5, 3, '0', false]) {
    assert.throws(() => act(room, guest, { ...guess, choice }), { status: 400 });
  }
  act(room, guest, guess);
  assert.throws(() => act(room, guest, guess), { status: 409 });
  assert.throws(() => act(room, host, { ...guess, choice: 1 }), { status: 409 });
  assert.throws(() => act(room, guest, { type: 'next', cardId }), { status: 403 });
  for (const token of [null, host, guest, other]) {
    const snapshot = state(JSON.parse(JSON.stringify(room)), token);
    assert.deepEqual(snapshot.round.quiz, { ...surprise, guess: surprise.correct });
    assert.deepEqual(snapshot.players, reveal.players.map(p =>
      p.id === reveal.turnId ? { ...p, score: 1, bonusScore: 1 } : p));
  }
  act(room, host, { type: 'next', cardId });
  assert.equal(state(room).turnId, state(room, other).me.id);
});

test('Игрок угадывает автора и сам отвечает на бонусный вопрос, получая два очка', () => {
  // One author per topic lets us choose a story by someone other than the picker.
  const { room, host, tokens: [first, guest, other] } = setup(3, 3, 1);
  const firstId = room.cards.find(c => c.authorId === room.players[0].id).id;
  act(room, host, { type: 'pick', cardId: firstId });
  act(room, first, { type: 'vote', cardId: firstId, choice: room.players[0].id });
  act(room, host, { type: 'reveal', cardId: firstId, force: true });
  assert.equal(state(room).round.prediction, room.players[0].id);
  assert.equal(state(room).round.predictionAwarded, false);
  assert.deepEqual(state(room).players.map(p => p.score), [0, 0, 0]);
  act(room, host, { type: 'next', cardId: firstId });
  const card = room.cards.find(c => c.authorId === room.players[2].id);
  card.surprise = facts[0];
  const cardId = card.id;
  act(room, guest, { type: 'pick', cardId });
  act(room, guest, { type: 'vote', cardId, choice: card.authorId });
  act(room, other, { type: 'vote', cardId, choice: room.players[0].id });
  act(room, host, { type: 'reveal', cardId, force: true });
  assert.deepEqual(state(room).players.map(p => p.score), [0, 1, 0]);
  act(room, host, { type: 'bonus', cardId });
  const guess = { type: 'guess', cardId, choice: card.surprise.correct };
  const missed = structuredClone(room);
  act(missed, guest, { ...guess, choice: (guess.choice + 1) % 3 });
  assert.throws(() => act(missed, host, guess), { status: 409 });
  assert.deepEqual(state(missed).players, state(room).players);
  assert.throws(() => act(room, host, guess), { status: 403 });
  act(room, guest, guess);
  assert.throws(() => act(room, host, guess), { status: 409 });
  act(room, host, { type: 'next', cardId });
  assert.deepEqual(state(room).players.map(p => [p.score, p.bonusScore]), [[0, 0], [2, 1], [0, 0]]);
});

test('В старых комнатах доступны новые вопросы, показ без ответа и пропуск до завершения партии', () => {
  const { room, host, tokens } = setup(3, 1, 1);
  for (const p of room.players) delete p.bonusScore;
  assert.deepEqual(state(room).players.map(p => p.bonusScore), [0, 0, 0]);
  const seen = new Set();
  for (const card of room.cards) card.surprise = 'Старое задание';
  room.cards.forEach(({ id: cardId }, i) => {
    act(room, host, { type: 'pick', cardId });
    act(room, host, { type: 'reveal', cardId, force: true });
    assert.equal(state(room).round.surprise, true);
    assert.ok(!JSON.stringify(state(room)).includes('Старое задание'));
    act(room, host, { type: 'bonus', cardId });
    const { question } = state(room).round.quiz;
    seen.add(question);
    assert.ok(facts.some(f => f.question === question));
    if (i !== 0) {
      const choice = i === 1 ? null : facts.find(f => f.question === question).correct;
      act(room, choice === null ? host : tokens[i], { type: 'guess', cardId, choice });
      assert.equal(state(room).round.quiz.guess, choice);
      assert.throws(() => act(room, host, { type: 'guess', cardId, choice: 1 }), { status: 409 });
    }
    act(room, host, { type: 'next', cardId });
    const earned = i === 2 ? 1 : 0;
    assert.deepEqual(state(room).players.map(p => [p.score, p.bonusScore]), [[0, 0], [0, 0], [earned, earned]]);
  });
  assert.equal(seen.size, Math.min(3, facts.length));
  assert.equal(room.phase, 'finished');
});

test('Демо с тремя темами и четырьмя ботами. Голоса, прогноз и ответ на бонус автоматические', t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { room, token } = createRoom('ABCDE', { ...settings, demo: true, storiesPerPlayer: 2 });
  const { cards } = state(room, token);
  assert.equal(cards.length, 12);
  assert.equal(state(room, token).me, null);
  assert.deepEqual(room.players.map(p => p.name), ['Дима', 'Лёша', 'Маша', 'Соня']);
  assert.ok(room.players.every(p => p.answers.length === 3));
  for (const { id: cardId } of cards) {
    act(room, token, { type: 'pick', cardId });
    const { round } = state(room, token);
    assert.equal(round.voted, 4);
    assert.throws(() => act(room, token, { type: 'vote', cardId, choice: 0 }), { status: 403 });
    act(room, token, { type: 'reveal', cardId });
    if (cardId === cards[0].id) assert.equal(state(room).phase, 'suspense');
    now += 3100;
    assert.ok(room.players.some(p => p.id === state(room).round.prediction));
    if (cardId === cards[0].id) {
      assert.equal(state(room).round.prediction, state(room).round.mistake.playerId);
      assert.equal(state(room).round.predictionAwarded, true);
    }
    if (cardId === cards[0].id) assert.equal(state(room).round.surprise, true);
    if (state(room).round.surprise) {
      act(room, token, { type: 'bonus', cardId });
      const before = state(room);
      act(room, token, { type: 'demoGuess', cardId });
      assert.throws(() => act(room, token, { type: 'demoGuess', cardId }), { status: 409 });
      const { quiz } = state(room).round;
      assert.ok([0, 1, 2].includes(quiz.guess));
      assert.deepEqual(state(room).players, before.players.map(p =>
        p.id === before.turnId && quiz.guess === quiz.correct
          ? { ...p, score: p.score + 1, bonusScore: p.bonusScore + 1 } : p));
    }
    act(room, token, { type: 'next', cardId });
  }
  assert.equal(room.phase, 'finished');
});

test('Свободный выбор тем и финал с равным числом попыток без раскрытия оставшихся ответов', () => {
  for (const n of [3, 6, 16]) {
    const { room, host, tokens: [guest] } = setup(n, 6, 6);
    const opened = new Set();
    function play(q) {
      const cardId = room.cards.find(c => !c.used && c.q === q).id;
      const action = type => act(room, host, { type, cardId, force: true });
      action('pick');
      assert.deepEqual(state(room).finish, {});
      assert.equal(state(room).round.authorId, undefined);
      action('reveal');
      const { round } = state(room);
      assert.equal(round.q, q);
      assert.ok(!opened.has(round.answer));
      opened.add(round.answer);
      action('next');
    }
    for (let i=0; i<n; i++) play(i%6);
    assert.deepEqual(state(room).finish.attempts, Array(n).fill(n-1));
    assert.equal(state(room).finish.extra, 0);
    play(3);
    assert.equal(state(room).finish.extra, n-1);
    assert.throws(() => act(room, guest, { type: 'balance' }), { status: 403 });
    act(room, host, { type: 'balance' });
    for (let left=n-1; left>0; left--) {
      const { topics, extra } = state(room).finish;
      assert.equal(extra, left);
      assert.ok(topics.length);
      const invalid = room.cards.find(c => !c.used && !topics.includes(c.q));
      if (invalid) assert.throws(() => act(room,host,{type:'pick',cardId:invalid.id}), {status:409});
      play(topics.at(-1));
    }
    const result = state(room);
    assert.equal(result.phase, 'finished');
    assert.equal(result.cards.filter(c => c.used).length, 2*n);
    assert.deepEqual(result.finish.attempts, Array(n).fill(2*n-2));
    assert.ok(!JSON.stringify(result).includes('История '));
  }
});

test('У каждого бонуса три разных варианта, один ответ, пояснение и источник', () => {
  const all = [...facts, ...previousFacts];
  assert.equal(new Set(all.map(f => f.question)).size, all.length);
  for (const fact of facts) {
    assert.equal(fact.options.length, 3);
    assert.equal(new Set(fact.options).size, 3);
    assert.ok([0,1,2].includes(fact.correct));
    assert.ok(fact.detail && fact.outlet && fact.options[fact.correct]);
    assert.equal(new URL(fact.source).protocol, 'https:');
  }
});

test('На самом большом поле все 32 бонуса берутся из новой подборки без повторов', () => {
  const { room } = setup(16, 10, 10);
  const questions = room.cards.filter(c => c.surprise).map(c => c.surprise.question);
  assert.equal(questions.length, 32);
  assert.equal(new Set(questions).size, 32);
  assert.ok(questions.every(q => facts.some(f => f.question === q)));
});

test('Бонусы обеих подборок переживают перезапуск, не выдают ответ и приносят +1', () => {
  for (const fact of [...previousFacts, ...facts]) {
    const { room, host, tokens } = setup(3, 1, 1);
    const card = room.cards.find(c => c.surprise);
    card.surprise = fact;
    const cardId = card.id;
    act(room, host, { type: 'pick', cardId });
    act(room, host, { type: 'reveal', cardId, force: true });
    const saved = restoreRoom(JSON.parse(JSON.stringify(room)));
    act(saved, host, { type: 'bonus', cardId });
    const hidden = { question: fact.question, options: fact.options };
    for (const viewer of [null, host, ...tokens]) {
      assert.deepEqual(state(saved, viewer).round.quiz, hidden);
    }
    act(saved, tokens[0], { type: 'guess', cardId, choice: fact.correct });
    assert.deepEqual(state(saved).round.quiz, { ...fact, guess: fact.correct });
    assert.equal(state(saved).players[0].bonusScore, 1);
  }
});

test('На выбор есть 30 вопросов и 6 стартовых. Десять тем допустимы, одиннадцать нет', async () => {
  const { questions: initial, library, groups } = await import('../public/ui.js');
  assert.equal(initial.length, 6);
  assert.equal(library.length, 30);
  assert.equal(groups.length * 6, library.length);
  assert.equal(new Set([...initial, ...library].map(q => q.title)).size, 36);
  for (const q of library) {
    assert.ok(q.title.length <= 30 && q.prompt.length <= 180 && q.followup);
  }
  for (const size of [6, 10]) {
    const { room } = createRoom('ABCDE', { questions:library.slice(0, size) });
    assert.equal(room.storiesPerPlayer, size);
  }
  assert.throws(() => createRoom('ABCDE', { questions:library.slice(0, 11) }), {status:400});
});

test('Новый год. Восемь текстовых вопросов и одна загрузка фото с подсказками, прежние десять тем остаются только для старых комнат', async () => {
  const { questions: initial, library, yearQuestions, yearQuestion, classicYearQuestions } = await import('../public/ui.js');
  const { questionnaire, preview, questionHelp } = await import('../public/preparation.js');
  assert.equal(yearQuestions.length, 9);
  assert.deepEqual(yearQuestions.map(q => q.title), ['Открытие года', 'Провал года', 'Фотография года', 'AI-откровение года', 'Достижение года', 'Переобувка года', 'Переживание года', 'Не буду в новом году', 'Цель на новый год']);
  assert.equal(classicYearQuestions.length, 10);
  for (const topic of classicYearQuestions) assert.equal(yearQuestion(topic), topic);
  assert.notEqual(yearQuestions[3].prompt, classicYearQuestions[2].prompt);
  assert.equal(new Set([...initial, ...library, ...yearQuestions].map(q => q.title)).size, 45);
  const { room } = createRoom('ABCDE', { questions: yearQuestions });
  const form = state(restoreRoom(JSON.parse(JSON.stringify(room))));
  const html = questionnaire(form);
  assert.equal(form.storiesPerPlayer, 9);
  assert.equal(html.match(/<textarea [^>]+><\/textarea>/g).length, 8);
  assert.equal(html.match(/<summary>Подсказка и пример<\/summary>/g).length, 8);
  assert.equal(html.match(/type="file"/g).length, 1);
  assert.ok(html.includes('accept="image/*"') && html.includes('id="answer-2"'));
  assert.equal(form.questions[2].type, 'image');
  assert.equal(questionHelp({...form.questions[2], type:'text'}), '');
  assert.equal(form.questions[1].title, 'Провал года');
  assert.equal(form.questions[1].prompt, 'Что у вас в этом году не получилось?');
  const last = yearQuestion(form.questions[6]);
  assert.equal(last.title, 'Переживание года');
  assert.equal(last.prompt, 'Какое событие этого года оставило в вас самый глубокий след?');
  assert.match(last.hint, /Иногда это большое событие, а иногда один разговор или объятие/);
  assert.equal(last.example, 'Минут пять стояли в прихожей в обнимку. Даже рюкзаки не сняли.');
  const hostPreview = preview(form);
  for (const q of form.questions) {
    const topic = yearQuestion(q);
    assert.ok(topic.hint && topic.example && topic.example.length <= 160 && topic.followup);
    assert.ok(hostPreview.includes(topic.title));
    for (const text of [topic.prompt, topic.hint, topic.example]) {
      assert.ok(html.includes(text) && hostPreview.includes(text));
    }
    assert.ok(!html.includes(topic.followup));
    assert.equal(questionHelp({...q, prompt:'Другой вопрос?'}), '');
  }
  assert.equal(questionHelp(initial[0]), '');
});

test('Прежняя ссылка на «Новый год» из десяти тем обновляет вопросы 2 и 10 только до старта и сохраняет ответы', async () => {
  const { previousYearFailure, previousYearEnding, classicYearQuestions: yearQuestions } = await import('../public/ui.js');
  const { questionnaire } = await import('../public/preparation.js');
  const current = createRoom('ABCDE', { questions: yearQuestions }).room.questions;
  const old = yearQuestions.with(1, previousYearFailure).with(9, previousYearEnding);
  for (const questions of [old, old.with(9, yearQuestions[9]), old.with(1, yearQuestions[1])]) {
    const { room, token } = createRoom('ABCDE', { questions });
    room.players.push({ id: 'one', name: 'Катя', ready: true, answers: questions.map((_, i) => 'История ' + i) });
    const restored = restoreRoom(structuredClone(room));
    assert.deepEqual(restored.players, room.players);
    assert.deepEqual(form(restored).questions, current);
    assert.deepEqual(state(restored, token).questions, current);
    const html = questionnaire(form(restored));
    for (const i of [1, 9]) assert.ok(html.includes(yearQuestions[i].hint));
    assert.deepEqual(restoreRoom(structuredClone(restored)), restored);
  }

  const { room } = createRoom('ABCDE', { questions: old });
  const custom = structuredClone(room);
  custom.questions[0].title = 'Свой вопрос';
  for (const original of [custom, { ...room, phase: 'board' }]) {
    const restored = restoreRoom(structuredClone(original));
    assert.deepEqual(restored.questions, original.questions);
    const html = questionnaire(form(restored));
    for (const i of [1, 9]) assert.ok(html.includes(old[i].hint));
  }
});

test('Вопрос-картинка. На карточке виден снимок, а имя появляется только после голосования', async () => {
  const { stage } = await import('../public/game.js');
  const { questionnaire } = await import('../public/preparation.js');
  const q = { type:'image', title:'Вид из окна', prompt:'Что вы видите за окном?' };
  const { room } = createRoom('ABCDE', { questions: [q, q] });
  const photos = questionnaire(state(room));
  assert.equal(photos.match(/type="file"/g).length, 2);
  assert.ok(!photos.includes('<textarea'));
  const view = { code:'ABCDE', role:'host', questions:[q], players:[{id:'one',name:'Алиса'}],
    phase:'vote', cards:[{used:true}], round:{q:0, cardId:'XYZ_123', voted:0, answer:''} };
  assert.match(stage(view), /\/api\/photo\/ABCDE\/XYZ_123/);
  assert.doesNotMatch(stage(view), /Алиса|написал|«»/);
  assert.match(stage(view), /Чьё фото/);
  const revealed = stage({...view,phase:'reveal',finish:{},round:{...view.round,authorId:'one',correct:[]}});
  assert.match(revealed, /Алиса/);
  assert.match(revealed, /\/api\/photo\/ABCDE\/XYZ_123/);
});

test('Старая комната до старта. Ключ ведущей остаётся прежним, анкеты игроков сохранены', () => {
  const { room } = createRoom('ABCDE', settings);
  const oldHost = joinRoom(room, { name: 'Катя' });
  const guest = joinRoom(room, { name: 'Игрок' });
  act(room, guest, { type: 'answers', answers: ['Черновик'], ready: false });
  delete room.host;
  const restored = restoreRoom(JSON.parse(JSON.stringify(room)));
  const admin = state(restored, oldHost);
  assert.equal(admin.role, 'host');
  assert.equal(admin.me, null);
  assert.deepEqual(admin.players.map(p => p.name), ['Игрок']);
  assert.ok(!JSON.stringify(admin).includes('Черновик'));
  assert.equal(state(restored, guest).me.answers[0], 'Черновик');
  assert.throws(() => act(restored, oldHost, { type: 'answers', answers: [], ready: false }), { status: 403 });
  act(restored, oldHost, { type: 'remove', playerId: admin.players[0].id });
  assert.equal(state(restoreRoom(restored), oldHost).turnId, null);
  assert.ok(joinRoom(restored, { name: 'Катя' }));
});

test('Старое демо. Первый участник становится ботом, голоса и результаты не теряются', t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { room, token } = createRoom('ABCDE', { ...settings, demo: true });
  const cardId = room.cards[0].id;
  act(room, token, { type: 'pick', cardId });
  const first = room.players[0];
  first.name = 'Вы';
  first.secret = room.host.secret;
  delete room.host;
  delete room.round.votes[first.id];
  const oldVotes = { ...room.round.votes };
  const pending = restoreRoom(room);
  assert.equal(state(pending, token).role, 'host');
  assert.equal(state(pending).round.voted, 4);
  for (const [id, value] of Object.entries(oldVotes)) assert.equal(pending.round.votes[id], value);
  act(pending, token, { type: 'reveal', cardId });
  now += 3100;
  const before = state(pending);
  first.name = 'Вы';
  first.secret = pending.host.secret;
  delete pending.host;
  const restored = restoreRoom(JSON.parse(JSON.stringify(pending)));
  assert.equal(state(restored).players[0].name, 'Дима');
  assert.deepEqual(state(restored, token), { ...before, role: 'host', voteSeconds: 45 });
  act(restored, token, { type: 'next', cardId });
  assert.equal(state(restored).phase, 'board');
});
