import { createHash, randomBytes, randomInt } from 'node:crypto';
import { demoAnswers, demoNames } from './content.mjs';
import { facts } from './facts.mjs';
import { awards, recordRound } from './awards.mjs';
import { classicYearQuestions, previousYearTopics, sameQuestion, voteTimer } from './public/ui.js';

export class GameError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function check(condition, message, status) {
  if (!condition) throw new GameError(message, status);
}

const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ';
const id = () => randomBytes(9).toString('base64url');
const digest = token => createHash('sha256').update(token).digest('hex');

export function randomCode() {
  return Array.from({ length: 5 }, () => alphabet[randomInt(alphabet.length)]).join('');
}

function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function field(value, max, label, optional = false) {
  check(typeof value === 'string', `Заполните поле «${label}».`);
  check(value.length <= 2048, `В поле «${label}» можно ввести до ${max} символов.`);
  const result = value.trim().normalize('NFC');
  // Keep multi-line stories and emoji, but require some visible text.
  check((optional && !result) || /[^\s\p{Default_Ignorable_Code_Point}\p{M}]/u.test(result),
    `Заполните поле «${label}».`);
  check(!/[\p{Cs}\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\u202A-\u202E]/u.test(result),
    `Уберите управляющие символы из поля «${label}».`);
  check([...result].length <= max, `В поле «${label}» можно ввести до ${max} символов.`);
  return result;
}

function nameKey(name) {
  return name.normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '')
    .trim().replace(/\s+/gu, ' ').toLowerCase();
}

function cleanName(value) {
  return field(value, 20, 'Имя').replace(/\s+/gu, ' ');
}

const hasImages = room => room.questions.some(q => q.type === 'image');

function cleanAnswers(room, answers, ready, collectPhoto) {
  check(typeof ready === 'boolean' && Array.isArray(answers) &&
    answers.length <= room.questions.length && (!ready || answers.length === room.questions.length), 'Проверьте ответы.');
  return room.questions.map((question, q) => {
    if (question.type === 'image') {
      check(ready && collectPhoto, 'Загрузите фото в анкете по ссылке на игру.', 409);
      // Only a private fingerprint for retries belongs in the JSON snapshot.
      return digest(collectPhoto(q, answers[q]));
    }
    const text = field(q < answers.length ? answers[q] : '', 160, 'Ответ', !ready);
    check(!/^data:image\//i.test(text), 'На этот вопрос нужен текстовый ответ.');
    return text;
  });
}

function addPlayer(room, value, answers, token = null) {
  const name = cleanName(value);
  check(!room.players.some(p => nameKey(p.name) === nameKey(name)),
    'Такое имя уже занято. Добавьте, например, первую букву фамилии.', 409);
  room.players.push({
    id: id(), name, secret: token && digest(token), ready: Boolean(answers), score: 0, bonusScore: 0,
    answers: answers || room.questions.map(() => ''),
  });
  return token;
}

export function createRoom(code, { questions, surprises = true, demo = false, storiesPerPlayer }) {
  check(typeof surprises === 'boolean' && typeof demo === 'boolean', 'Проверьте настройки игры.');
  check(Array.isArray(questions) && questions.length >= 1 && questions.length <= 10,
    'Выберите от одной до десяти тем.');
  check(!demo || [3, 6].includes(questions.length), 'В пробной игре три или шесть тем.');
  check(questions.every(q => q?.type === undefined || q.type === 'text' || q.type === 'image'),
    'Неизвестный тип вопроса.');
  check(!demo || !questions.some(q => q?.type === 'image'), 'Фото доступны только в обычной игре.');
  if (storiesPerPlayer === undefined || demo) storiesPerPlayer = questions.length;
  check(Number.isInteger(storiesPerPlayer) && storiesPerPlayer > 0 && storiesPerPlayer <= questions.length,
    `Число ответов от каждого игрока должно быть от 1 до ${questions.length}.`);
  const token = randomBytes(24).toString('base64url');
  const room = {
    code,
    host: { secret: digest(token) },
    phase: 'lobby',
    questions: questions.map(q => ({
      title: field(q?.title, 30, 'Тема'),
      prompt: field(q?.prompt, 180, 'Вопрос'),
      ...(q.type === undefined ? {} : { type: q.type }),
    })),
    surprises: demo || surprises, demo, storiesPerPlayer, players: [], cards: [], turn: 0, round: null,
  };
  if (demo) {
    demoNames.forEach((bot, index) => {
      addPlayer(room, bot, demoAnswers[index].slice(0, questions.length));
    });
    start(room);
  }
  return { room, token };
}

// Upgrade in memory on read. Persist only with the next successful join or action.
export function restoreRoom(room) {
  // An open preset may still contain either or both earlier prompts.
  if (room.phase === 'lobby' && room.questions.length === classicYearQuestions.length &&
      room.questions.every((q, i) => sameQuestion(q, classicYearQuestions[i]) ||
        (previousYearTopics.has(i) && sameQuestion(q, previousYearTopics.get(i))))) {
    for (const i of previousYearTopics.keys()) {
      const { title, prompt } = classicYearQuestions[i];
      Object.assign(room.questions[i], { title, prompt });
    }
  }
  // Old rooms stored the host credential on player zero.
  if (room.host) return room;
  if (room.phase === 'lobby') {
    room.host = room.players.shift();
  } else {
    // Keep references to stories, votes and scores in an ongoing game.
    const first = room.players[0];
    room.host = { secret: first.secret };
    first.secret = null;
    if (room.demo) {
      first.name = demoNames[0];
      if (room.phase === 'vote') completeBotVotes(room, activeCard(room, room.round.cardId));
    }
  }
  return room;
}

function requirePhase(room, phase) {
  check(visiblePhase(room) === phase, 'Игра уже перешла к другому этапу. Обновите страницу.', 409);
}

// Keep one server deadline for every screen, even after a restart. The
// transaction that accepts the reveal has already recorded the scores once.
function visiblePhase(room, now = Date.now()) {
  return room.phase === 'reveal' && room.round?.revealAt > now ? 'suspense' : room.phase;
}

const maxPlayers = 16;
const betLimit = 3;
const voteSeconds = room => room.voteSeconds ?? voteTimer.defaultSeconds;

function checkAdmission(room) {
  check(room.phase === 'lobby', 'Игра уже началась. Новые участники пока не могут войти.', 409);
  check(room.players.length < maxPlayers, 'В комнате уже 16 игроков.', 409);
}

export function joinRoom(room, { name }) {
  checkAdmission(room);
  check(!hasImages(room), 'Обновите страницу и заполните анкету с фотографиями.', 409);
  return addPlayer(room, name, null, randomBytes(24).toString('base64url'));
}

export function form(room) {
  const now = Date.now();
  expireVote(room, now);
  const { code, questions, storiesPerPlayer } = room;
  return { code, questions, storiesPerPlayer, phase: visiblePhase(room, now), full: room.players.length >= maxPlayers };
}

export function submitForm(room, { name, answers, submissionId }, collectPhoto) {
  check(typeof submissionId === 'string' && /^[a-f\d]{64}$/i.test(submissionId),
    'Не удалось определить анкету. Обновите страницу.');
  // The client generates a fresh 256-bit secret per submission. Recover the
  // same session on retry without storing that secret or the session token.
  const token = digest('submit:' + room.code + ':' + submissionId.toLowerCase());
  const secret = digest(token);
  const previous = room.players.find(p => p.secret === secret);
  if (previous) {
    const submitted = cleanAnswers(room, answers, true, collectPhoto);
    check(previous.name === cleanName(name) && submitted.every((v, i) => previous.answers[i] === v),
      'Анкета уже отправлена. Изменить ответы нельзя.', 409);
    return token;
  }
  check(!room.removed?.includes(secret), 'Ведущий удалил эту анкету.', 409);
  checkAdmission(room);
  return addPlayer(room, name, cleanAnswers(room, answers, true, collectPhoto), token);
}

function identify(room, token) {
  if (token == null) return { role: 'screen' };
  if (typeof token === 'string' && /^[A-Za-z0-9_-]{32,64}$/.test(token)) {
    const hash = digest(token);
    if (room.host.secret === hash) return { role: 'host' };
    const player = room.players.find(p => p.secret === hash);
    if (player) return { role: 'player', player };
  }
  throw new GameError('Вы больше не в этой комнате. Войдите заново.', 401);
}

function start(room) {
  check(room.players.length >= 3, 'Для игры нужны хотя бы три участника.', 409);
  check(room.players.every(p => p.ready), 'Пока не все заполнили анкету.', 409);
  // Deal from a continuous cycle of shuffled topics. Each player gets distinct
  // topics, and the number of cards per row differs by at most one.
  const topics = shuffle(room.questions.map((_, q) => q));
  const rows = room.questions.map(() => []);
  let cursor = 0;
  for (const player of shuffle([...room.players])) {
    for (let i = 0; i < room.storiesPerPlayer; i++) {
      const q = topics[cursor++ % topics.length];
      rows[q].push({ id: id(), q, authorId: player.id, used: false });
    }
  }
  room.cards = rows.flatMap(shuffle);
  if (room.surprises) {
    const count = Math.max(1, Math.round(room.cards.length / 5));
    const spots = shuffle([...room.cards]);
    // Keep a snapshot so an edit to the facts file cannot change a running game.
    shuffle([...facts]).slice(0, count).forEach((fact, i) => { spots[i].surprise = fact; });
  }
  room.phase = 'board';
}

// A card fixes the topic and any hidden bonus. Deal its author only when
// opened so players can pick topics freely even in a short game.
function counts(room) {
  const heard = new Map(room.players.map(p => [p.id, 0]));
  let total = 0;
  for (const card of room.cards) {
    if (!card.used) continue;
    heard.set(card.authorId, heard.get(card.authorId) + 1);
    total++;
  }
  const target = room.closing || Math.max(...heard.values());
  return { heard, total, target, remaining: target * room.players.length - total };
}

function pick(room, cardId) {
  const card = room.cards.find(c => c.id === cardId);
  check(card && !card.used, 'Карта недоступна. Выберите другую.', 409);
  const { heard } = counts(room);
  const row = room.cards.filter(c => c.q === card.q && !c.used);
  const min = Math.min(...row.map(c => heard.get(c.authorId)));
  check(!room.closing || min < room.closing, 'Для завершения выберите одну из доступных тем.', 409);
  const candidates = row.filter(c => heard.get(c.authorId) === min);
  const chosen = candidates[randomInt(candidates.length)];
  [chosen.authorId, card.authorId] = [card.authorId, chosen.authorId];
  if (room.demo && !card.surprise && !room.cards.some(c => c.used)) {
    const bonus = room.cards.find(c => c.surprise);
    if (bonus) {
      card.surprise = bonus.surprise;
      delete bonus.surprise;
    }
  }
  card.used = true;
  room.phase = 'vote';
  room.round = { cardId, votes: {}, bets: [], voteEndsAt: Date.now() + voteSeconds(room) * 1000 };
  if (room.demo) completeBotVotes(room, card);
}

function completeBotVotes(room, card) {
  // Demonstrate a split decision on the first card: two follow a false lead.
  const decoy = room.cards.filter(c => c.used).length === 1
    ? room.players.find(p => p.id !== card.authorId) : null;
  // Show how a stake works from the very first demo round.
  const bettor = room.players.find(p => p.id !== card.authorId &&
    !Object.hasOwn(room.round.votes, p.id) && (p.betsUsed ?? 0) < betLimit);
  for (const bot of room.players) {
    if (Object.hasOwn(room.round.votes, bot.id)) continue;
    const others = room.players.filter(p => p !== bot);
    let choice;
    if (bot.id === card.authorId) choice = decoy?.id ?? room.players[randomInt(room.players.length)].id;
    else if (decoy) choice = bot === decoy ? card.authorId : decoy.id;
    else choice = others[randomInt(others.length)].id;
    vote(room, bot, { cardId: card.id, choice, bet: bot === bettor });
  }
}

function activeCard(room, cardId) {
  check(room.round.cardId === cardId, 'Эта карта уже закрыта.', 409);
  return room.cards.find(c => c.id === cardId);
}

function vote(room, player, action) {
  const card = activeCard(room, action.cardId);
  const { choice, bet = false } = action;
  check(!Object.hasOwn(room.round.votes, player.id), 'Ваш голос уже принят.', 409);
  check(typeof bet === 'boolean', 'Проверьте ставку.');
  if (player.id === card.authorId) {
    check(!bet, 'На свой прогноз поставить нельзя.');
    check(room.players.some(p => p.id === choice),
      'Выберите себя или другого игрока. Если видите числа, обновите страницу.');
  } else {
    check(choice !== player.id && room.players.some(p => p.id === choice),
      'Выберите другого игрока.');
    if (bet) {
      check((player.betsUsed ?? 0) < betLimit, 'Все три ставки уже использованы. Выберите имя без ставки.', 409);
      (room.round.bets ??= []).push(player.id);
    }
  }
  room.round.votes[player.id] = choice;
}

// Use the very same calculation for scoring and for the per-player result.
function ballotResult(round, playerId, authorId) {
  const choice = round.votes[playerId] ?? null;
  const bet = choice !== null && Boolean(round.bets?.includes(playerId));
  const hit = choice === authorId;
  const points = bet ? (hit ? 2 : -1) : Number(hit);
  return { playerId, choice, bet, points };
}

// Resolve on the first read or action after the deadline, even if every
// browser was asleep. Older cards without a deadline stay under host control.
function expireVote(room, now) {
  if (room.phase !== 'vote') return;
  const { cardId, voteEndsAt } = room.round;
  if (Number.isFinite(voteEndsAt) && now >= voteEndsAt) {
    reveal(room, { cardId, force: true }, voteEndsAt);
  }
}

function reveal(room, action, at = Date.now()) {
  const card = activeCard(room, action.cardId);
  const { votes } = room.round;
  check(action.force === true || Object.keys(votes).length === room.players.length,
    'Не все успели проголосовать.', 409);
  const mistake = recordRound(room, card.authorId);
  if (mistake) {
    room.round.mistake = mistake;
    room.round.before = room.players.map(p => p.score);
    room.round.revealAt = at + 3000;
  }
  for (const p of room.players) {
    // recordRound keeps prediction accuracy for the reveal and the oracle award only.
    if (p.id === card.authorId) continue;
    const ballot = ballotResult(room.round, p.id, card.authorId);
    if (ballot.bet) {
      p.betsUsed = (p.betsUsed ?? 0) + 1;
      p.betsWon = (p.betsWon ?? 0) + Number(ballot.points > 0);
    }
    p.score += ballot.points;
  }
  room.phase = 'reveal';
}

function finishGame(room) {
  room.phase = 'finished';
  const list = awards(room);
  if (list.length) {
    // Reveal the full recap automatically if the host leaves after the game.
    room.ceremony = { list, step: 0, until: Date.now() + 5 * 60_000 };
  }
}

function awardStep(ceremony, now = Date.now()) {
  return now < ceremony.until ? ceremony.step : ceremony.list.length + 1;
}

function openBonus(room, cardId) {
  const card = activeCard(room, cardId);
  check(card.surprise, 'Под этой картой нет бонусного вопроса.', 409);
  // Old saves had a text challenge. Keep its slot but replace it with a quiz.
  if (typeof card.surprise === 'string') {
    const used = new Set(room.cards.map(c => c.surprise?.question));
    const fresh = facts.filter(f => !used.has(f.question));
    const deck = fresh.length ? fresh : facts;
    card.surprise = deck[randomInt(deck.length)];
  }
  room.phase = 'bonus';
}

// The store commits a new snapshot only after the whole action has succeeded.
export function act(room, token, action) {
  const { player, role } = identify(room, token);
  check(role !== 'screen', 'Войдите в комнату.', 401);
  expireVote(room, Date.now());
  if (action.type === 'vote' && room.round?.cardId === action.cardId && room.phase !== 'vote') {
    throw new GameError('Голосование уже закончилось.', 409);
  }
  const host = role === 'host';
  const requireHost = () => check(host, 'Это может сделать только ведущий.', 403);
  const requirePlayer = () => check(player, 'Отвечать можно только с телефона игрока.', 403);
  switch (action.type) {
    case 'setVoteSeconds':
      requireHost();
      check(room.phase !== 'finished', 'Игра уже закончилась.', 409);
      check(Number.isInteger(action.seconds) && action.seconds >= 1 && action.seconds <= voteTimer.maxSeconds,
        `Выберите от 1 до ${voteTimer.maxSeconds} секунд.`);
      // The current card keeps the deadline all players already saw.
      room.voteSeconds = action.seconds;
      break;
    case 'answers': {
      requirePlayer();
      requirePhase(room, 'lobby');
      check(!hasImages(room), 'Отправьте фотографии через анкету.', 409);
      check(!player.ready, 'Анкета уже отправлена. Изменить ответы нельзя.', 409);
      const { answers, ready } = action;
      player.answers = cleanAnswers(room, answers, ready);
      player.ready = ready;
      break;
    }
    case 'remove': {
      requireHost();
      requirePhase(room, 'lobby');
      const index = room.players.findIndex(p => p.id === action.playerId);
      check(index >= 0, 'Выберите участника, которого хотите убрать.');
      const [removed] = room.players.splice(index, 1);
      // A late retry must not restore a questionnaire removed by the host.
      if (removed.ready) (room.removed ??= []).push(removed.secret);
      break;
    }
    case 'start':
      requireHost();
      requirePhase(room, 'lobby');
      start(room);
      break;
    case 'pick':
      requirePhase(room, 'board');
      check(host || player === room.players[room.turn], 'Сейчас ход другого игрока.', 403);
      pick(room, action.cardId);
      break;
    case 'vote':
      requirePlayer();
      requirePhase(room, 'vote');
      vote(room, player, action);
      break;
    case 'reveal':
      requireHost();
      requirePhase(room, 'vote');
      reveal(room, action);
      break;
    case 'bonus':
      requireHost();
      requirePhase(room, 'reveal');
      openBonus(room, action.cardId);
      break;
    case 'demoGuess':
    case 'guess': {
      requirePhase(room, 'bonus');
      const card = activeCard(room, action.cardId);
      const picker = room.players[room.turn];
      check(!Object.hasOwn(room.round, 'guess'), 'Ответ уже открыт.', 409);
      let choice = action.choice;
      if (action.type === 'demoGuess') {
        requireHost();
        check(room.demo, 'Автоматический ответ доступен только в демо.', 403);
        choice = randomInt(card.surprise.options.length);
      } else if (choice === null) {
        requireHost();
      } else {
        requirePlayer();
        check(player === picker, 'Сейчас ход другого игрока.', 403);
        check(Number.isInteger(choice) && choice >= 0 && choice <= 2, 'Выберите один из трёх вариантов.');
      }
      room.round.guess = choice;
      if (choice !== null && choice === card.surprise.correct) {
        picker.score++;
        picker.bonusScore = (picker.bonusScore ?? 0) + 1;
        room.round.bonusAwarded = true;
      }
      break;
    }
    case 'next':
      requireHost();
      if (room.phase !== 'bonus') requirePhase(room, 'reveal');
      activeCard(room, action.cardId);
      room.round = null;
      room.turn = (room.turn + 1) % room.players.length;
      if (room.cards.every(c => c.used) || (room.closing && !counts(room).remaining)) finishGame(room);
      else room.phase = 'board';
      break;
    case 'balance': {
      requireHost();
      requirePhase(room, 'board');
      const { target, remaining } = counts(room);
      check(remaining && !room.closing, 'Дополнительные карточки уже не нужны.', 409);
      room.closing = target;
      break;
    }
    case 'finish':
      requireHost();
      requirePhase(room, 'board');
      finishGame(room);
      break;
    case 'award': {
      requireHost();
      requirePhase(room, 'finished');
      const c = room.ceremony;
      check(c && action.step === awardStep(c) && action.step <= c.list.length,
        'Вручение уже перешло дальше.', 409);
      c.step = action.all === true ? c.list.length + 1 : c.step + 1;
      break;
    }
    default:
      throw new GameError('Неизвестное действие.');
  }
}

function publicPlayer({ id, name, ready, score, bonusScore = 0, predictionScore = 0, betsUsed = 0, betsWon = 0 }, phase) {
  const info = { id, name, ready, score, bonusScore };
  if (phase !== 'lobby' && phase !== 'vote' && phase !== 'suspense') {
    // Each winning bet adds one extra point and each lost bet subtracts one.
    // Older rooms retain their earned forecast points, separate from correct guesses.
    const correctGuesses = score - bonusScore - predictionScore - betsWon + (betsUsed - betsWon);
    Object.assign(info, { correctGuesses, predictionScore, betsUsed, betsWon });
  }
  return info;
}

// Public ballots are limited to the revealed card. Do not expose private
// answers, the deck's authors or the order in which votes arrived.
export function state(room, token, joinUrl) {
  const { role, player } = identify(room, token);
  const now = Date.now();
  expireVote(room, now);
  const phase = visiblePhase(room, now);
  const me = player ? { id: player.id } : null;
  if (me && room.phase !== 'lobby') me.betsLeft = betLimit - (player.betsUsed ?? 0);
  if (player && !player.ready && room.phase === 'lobby' && !hasImages(room)) me.answers = player.answers;
  let round = null;
  if (room.round) {
    const { cardId, votes } = room.round;
    const { q, authorId, surprise } = activeCard(room, cardId);
    const author = room.players.find(p => p.id === authorId);
    const answer = room.questions[q].type === 'image' ? '' : author.answers[q];
    round = { cardId, q, answer, voted: Object.keys(votes).length };
    if (phase === 'vote' && room.round.voteEndsAt != null) round.voteEndsAt = room.round.voteEndsAt;
    if (me) {
      me.isAuthor = me.id === authorId;
      if (Object.hasOwn(votes, me.id)) me.vote = votes[me.id];
      if (room.round.bets?.includes(me.id)) {
        me.bet = true;
        // The player sees their remaining allowance immediately. Public
        // counters and scores change only once, on reveal.
        if (room.phase === 'vote') me.betsLeft--;
      }
    }
    if (room.round.mistake) round.mistake = room.round.mistake;
    if (phase === 'suspense') round.waitMs = room.round.revealAt - now;
    if (phase === 'reveal' || phase === 'bonus') {
      round.authorId = authorId;
      round.ballots = room.players.filter(p => p.id !== authorId)
        .map(p => ballotResult(room.round, p.id, authorId));
      round.correct = round.ballots.filter(b => b.points > 0).map(b => b.playerId);
      round.bets = round.ballots.filter(b => b.bet).map(b => b.playerId);
      if (surprise) round.surprise = true;
      if (Object.hasOwn(votes, authorId)) {
        round.prediction = votes[authorId];
        if (typeof round.prediction === 'string') {
          round.predictionAwarded = Boolean(room.round.predictionAwarded);
          if (room.round.predictionTie) round.predictionTie = true;
        }
      }
    }
    if (room.phase === 'bonus') {
      const { question, options, correct, detail, source, outlet } = surprise;
      round.quiz = { question, options };
      if (Object.hasOwn(room.round, 'guess')) {
        round.bonusAwarded = Boolean(room.round.bonusAwarded);
        Object.assign(round.quiz, { guess: room.round.guess, correct, detail, source, outlet });
      }
    }
  }
  const finish = {};
  if (['board', 'finished'].includes(phase)) {
    const { heard, total, target, remaining } = counts(room);
    finish.extra = remaining;
    finish.attempts = room.players.map(p => total - heard.get(p.id));
    if (room.closing) {
      finish.topics = [...new Set(room.cards.filter(c => !c.used && heard.get(c.authorId) < target).map(c => c.q))];
    }
    if (phase === 'finished' && room.ceremony) {
      const step = awardStep(room.ceremony, now);
      const { list } = room.ceremony;
      finish.ceremony = { step, total: list.length, awards: list.slice(0, step) };
    }
  } else if (room.closing && ['reveal', 'bonus'].includes(phase)) {
    finish.last = !counts(room).remaining;
  }
  return {
    code: room.code, phase, questions: room.questions, storiesPerPlayer: room.storiesPerPlayer,
    finish,
    surprises: room.surprises, demo: room.demo, role,
    ...(role === 'host' ? { voteSeconds: voteSeconds(room) } : {}),
    players: room.players.map((p, i) => {
      const info = publicPlayer(p, phase);
      if (phase === 'suspense') info.score = room.round.before[i];
      return info;
    }),
    me, turnId: room.players[room.turn]?.id ?? null,
    cards: room.cards.map(({ id, q, used }) => ({ id, q, used })),
    round, joinUrl,
  };
}
