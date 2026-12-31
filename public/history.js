import { classicYearQuestions, esc, icon, plural, presets, sameQuestion } from './ui.js'

const hostKey = code => 'year-stories/host/' + code

function hostedCodes(storage) {
  const index = storage.getItem('year-stories/host-rooms') || ''
  const codes = new Set([storage.getItem('year-stories/latest-host'), ...index.split(',')])
  // Older versions dropped finished games from the index but kept the host key.
  for (let i = 0; i < storage.length; i++) {
    const match = /^year-stories\/host\/([A-Z]{5})$/.exec(storage.key(i))
    if (match) codes.add(match[1])
  }
  return [...codes].filter(code => /^[A-Z]{5}$/.test(code) &&
    storage.getItem('year-stories/demo/' + code) !== '1' && storage.getItem(hostKey(code)))
}

export function hasHostedRooms(storage) {
  return hostedCodes(storage).length > 0
}

async function summary(code, token, request) {
  if (!token) return
  const unavailable = {code, phase:'unavailable', questions:[], storiesPerPlayer:null, surprises:null, playerCount:null}
  let room
  try {
    room = await request('state', {code,token})
  } catch (error) {
    if (error?.status === 404 || error?.status === 401) return
    return unavailable
  }
  if (room?.demo || (room?.role && room.role !== 'host') || (room?.code && room.code !== code)) return
  if (room?.role !== 'host' || room.code !== code || typeof room.phase !== 'string' ||
      !Array.isArray(room.players) || !Array.isArray(room.questions) || !room.questions.length ||
      !room.questions.every(q => typeof q?.title === 'string' && typeof q.prompt === 'string')) return unavailable

  // Keep the reusable form and counts only. State can contain a revealed story.
  const questions = room.questions.map(({title,prompt,type}) => ({title,prompt,...(type ? {type} : {})}))
  return {code, phase:room.phase, questions, storiesPerPlayer:room.storiesPerPlayer,
    surprises:room.surprises, playerCount:room.players.length}
}

export async function loadHostedRooms(storage, request) {
  const codes = hostedCodes(storage)
  const rooms = []
  let cursor = 0
  // Preserve the saved order even when a newer game takes longer to open.
  async function load() {
    while (cursor < codes.length) {
      const i = cursor++
      const code = codes[i]
      rooms[i] = await summary(code, storage.getItem(hostKey(code)), request)
    }
  }
  await Promise.all(Array.from({length:Math.min(4,codes.length)}, load))
  return rooms.filter(Boolean)
}

// The classic ten have no id: repeating such a room copies its questions.
const earlierSets = [{title:'Новый год', topics:classicYearQuestions}]
export function matchPreset(topics) {
  return [...presets,...earlierSets].find(set=>set.topics.length===topics.length &&
    topics.every((q,i)=>sameQuestion(set.topics[i],q)))
}

export function hostedRoomRow(room) {
  const {code,questions,phase,playerCount}=room
  const unavailable=phase==='unavailable'
  const finished=phase==='finished'
  const set=matchPreset(questions)
  const title=set?.title || questions[0]?.title || 'Игра'
  const n=questions.length
  const status=unavailable?'Не удалось обновить':finished?'Завершена':phase==='lobby'?'Сбор историй':'Идёт игра'
  const action=finished?'Итоги':phase==='lobby'?'Анкета':unavailable?'Открыть':'Продолжить'
  return `<article class="saved-game">
    <div class="spread"><b>${esc(title)}</b><span class="game-code">${esc(code)}</span></div>
    <p class="muted">${status}${unavailable?'':` · ${n} ${plural(n,'вопрос','вопроса','вопросов')} · ${playerCount} ${plural(playerCount,'игрок','игрока','игроков')}`}</p>
    <div class="line"><a class="smallbtn" href="/host/${esc(code)}">${action} ${icon('arrow')}</a>
    ${unavailable?'':`<button class="link" data-do="repeat" data-id="${esc(code)}">${icon('copy')}Повторить вопросы</button>`}</div>
  </article>`
}
