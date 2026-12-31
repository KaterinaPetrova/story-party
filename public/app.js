import { icon, esc, btn, submit, questions, yearQuestions, sameQuestion, library, groups, rules, plural, meetQuestions, presets, presetCards, voteTimer } from './ui.js'
import { hasHostedRooms, loadHostedRooms, hostedRoomRow, matchPreset } from './history.js'
import { board, stage, final } from './game.js'
import { setupPhotoFields, validatePhotoFields } from './photos.js'
import { lobby, roster, invite, preview, questionHelp, questionnaire, waiting, ticketView } from './preparation.js'

const $ = selector => document.querySelector(selector)
const main = $('#main')
const modal = $('dialog')
const [, mode, pathCode] = location.pathname.split('/')
const screen = mode === 'screen'
const admin = mode === 'host'
const code = pathCode?.toUpperCase()
const key = c => 'year-stories/session/' + c
const hostKey = c => 'year-stories/host/' + c
const token = screen ? null : localStorage.getItem(admin?hostKey(code):key(code))
let state, busy = false, revision = 0, toastTimer, submissionId
let sound = localStorage.getItem('year-stories/sound') === '1', audio
let timer, lastSync, demoTimer, demoPick, gone = false
let voteTick, serverOffset = Date.now()-performance.now()
const draftKey = 'year-stories/answers/' + code
const hostIndex = 'year-stories/host-rooms'
const isCode = c => /^[A-Z]{5}$/.test(c)

function soundLabel() {
  const b = $('.sound')
  b.innerHTML = icon(sound ? 'sound' : 'mute')
  b.title = sound ? 'Выключить звук' : 'Включить звук'
  b.setAttribute('aria-label', b.title)
}
function chime(notes) {
  if (!sound || !window.AudioContext) return
  audio ??= new AudioContext()
  if (audio.state === 'suspended') audio.resume().catch(()=>{})
  notes.forEach((f,i)=>{
    const tone=audio.createOscillator(), gain=audio.createGain(), t=audio.currentTime+i*.1
    tone.frequency.value=f
    gain.gain.setValueAtTime(.0001,t)
    gain.gain.exponentialRampToValueAtTime(.09,t+.018)
    gain.gain.exponentialRampToValueAtTime(.0001,t+.52)
    tone.connect(gain).connect(audio.destination)
    tone.start(t)
    tone.stop(t+.54)
  })
}
function icons() {
  document.querySelectorAll('[data-icon]').forEach(n => n.innerHTML=icon(n.dataset.icon))
  soundLabel()
}
function toast(msg,duration=5000) {
  clearTimeout(toastTimer)
  const target = modal.open ? $('#modal-error') : $('#toast')
  target.textContent = msg
  toastTimer = setTimeout(()=>target.textContent='',duration)
}
function open(title,html) {
  modal.innerHTML = `<div class="spread"><h2 id="modal-heading">${title}</h2>${btn('close','','smallbtn round','close','aria-label="Закрыть"')}</div>
    ${html}<p id="modal-error" role="alert"></p>`
  if(!modal.open) modal.showModal()
  modal.scrollTop = 0
}
function confirmAction(title,text,button,action,attrs='') {
  open(title,`<p>${text}</p><div class="line">${btn('close','Отмена')}${btn(action,button,'red','',attrs)}</div>`)
}
function voteSettings() {
  const seconds=state.voteSeconds
  const choices=[30,45,60,90].map(n=>btn('chooseSeconds',n+' с','smallbtn','',
    `data-value="${n}" aria-pressed="${seconds===n}"`)).join('')
  open('Время на голосование',`<form id="vote-settings" class="stack">
    <p>Новое время будет действовать со следующей карточки в этой игре.</p>
    <div class="presets timer-presets" role="group" aria-label="Быстрый выбор">${choices}</div>
    <label class="line">Секунды
      <input type="number" inputmode="numeric" name="seconds" min="1" max="${voteTimer.maxSeconds}" required value="${seconds}" aria-describedby="seconds-range">
      <span class="muted" id="seconds-range">от 1 до ${voteTimer.maxSeconds}</span>
    </label>
    ${submit('Сохранить','yellow wide')}
  </form>`)
}
function highlightSeconds(input) {
  for(const button of input.form.querySelectorAll('[data-do=chooseSeconds]')) {
    button.setAttribute('aria-pressed',input.valueAsNumber===Number(button.dataset.value))
  }
}
function myRooms() {
  const saved = (localStorage.getItem(hostIndex)||'').split(',')
  return [...new Set([localStorage.getItem('year-stories/latest-host'),...saved])]
    .filter(c=>isCode(c)&&localStorage.getItem(hostKey(c)))
}
function showHome() {
  main.replaceChildren($('#home').content.cloneNode(true))
  if (document.body.hasAttribute('data-guest')) {
    $('[data-do=create]').remove()
    $('[data-do=demo]').remove()
    $('.quick-start').remove()
  } else $('.quick-sets').innerHTML=presetCards()
  const recent = localStorage.getItem('year-stories/latest')
  if (!document.body.hasAttribute('data-guest') && hasHostedRooms(localStorage)) {
    $('#again').innerHTML = btn('myGames','Мои игры','link','screen')
  }
  if (/^[A-Z]{5}$/.test(recent) && localStorage.getItem(key(recent))) {
    $('#again').insertAdjacentHTML('beforeend',`<a class="link" href="/room/${recent}">${icon('enter')}Вернуться в игру ${recent}</a>`)
  }
}
async function showGames() {
  open('Мои игры',`<p class="muted">Игры, которые вы создали в этом браузере. Можно открыть комнату или создать новую с теми же вопросами и пустыми анкетами.</p>
    <div id="saved-games" class="stack" aria-live="polite">Загружаем игры…</div>`)
  const list=$('#saved-games')
  const rooms=await loadHostedRooms(localStorage,request)
  if(!list.isConnected) return
  const active=rooms.filter(room=>room.phase!=='finished')
  const finished=rooms.filter(room=>room.phase==='finished')
  list.innerHTML=rooms.length?
    active.map(hostedRoomRow).join('')+(finished.length?'<h3>Завершённые</h3>'+finished.map(hostedRoomRow).join(''):''):
    '<p>Здесь появятся созданные вами игры. Демо в список не попадают.</p>'
  list.querySelectorAll('[data-do=repeat]').forEach(button=>{
    const room=rooms.find(r=>r.code===button.dataset.id)
    button.onclick=()=>setup(matchPreset(room.questions)?.id || 'copy',room)
  })
}
function setup(initial='meet',source=null) {
  const sets=presets.slice()
  if(initial==='copy') sets.unshift({id:'copy', title:'Из '+source.code, topics:source.questions})
  open('Создать игру',`
    <form id="create" class="stack">
      <p class="hint">${source?'Из игры '+esc(source.code)+' взяли только вопросы и настройки. У новой комнаты будет свой код.':'Отправьте анкету друзьям заранее. Игру можно запустить в день встречи.'}</p>
      <section>
        <div class="presets" role="group" aria-label="Набор вопросов">
          ${sets.map(({id,title,topics,adult})=>`<button type="button" data-preset="${id}">${esc(title)}${adult?' 18+':''} · ${topics.length}</button>`).join('')}
        </div>
        <div class="spread"><strong>Вопросы для всех</strong><span id="amount" class="muted"></span></div>
        <p class="muted">Нажмите на тему, чтобы изменить вопрос или выбрать тип ответа.</p>
        <div id="topics"></div>
        <div class="spread" id="add-topic">${btn('catalog','Все темы','link','plus')}${btn('add','Свой вопрос','link','edit')}</div>
      </section>
      <p class="muted" id="limit-hint"></p>
      <details class="more-settings" id="limit-settings">
        <summary>Сделать поле меньше</summary>
        <label>Сколько ответов каждого игрока попадёт на поле?
          <select id="limit" name="limit"></select>
        </label>
      </details>
      <label class="line"><input type="checkbox" name="surprises" checked>Спрятать бонусные вопросы на поле</label>
      <p class="muted joinhint">В подборке 40 необычных новостей 2026 года. За партию они не повторяются. Отвечает тот, чей ход. За верный ответ ещё +1.</p>
      ${submit('Создать анкету для игры')}
    </form>`)
  const drafts = Object.fromEntries(sets.map(set=>[set.id,{topics:set.topics,surprises:Boolean(set.bonus)}]))
  const surprises=$('#create [name=surprises]')
  if(source) {
    drafts[initial]={topics:source.questions,limit:source.storiesPerPlayer,surprises:source.surprises!==false}
  }
  const buttons = [...$('#create').querySelectorAll('[data-preset]')]
  let active
  function choose(name) {
    if (name===active) return
    // Keep edits and card limits independent when comparing sets.
    const limit=$('#limit')
    if (active) drafts[active]={topics:currentTopics(),limit:limit.value,surprises:surprises.checked}
    active=name
    buttons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.preset===active)))
    $('#topics').replaceChildren()
    const draft=drafts[active]
    surprises.checked=draft.surprises!==false
    draft.topics.forEach(q=>addTopic(q))
    limit.value=draft.limit || draft.topics.length
    hint()
  }
  buttons.forEach(b=>b.onclick=()=>choose(b.dataset.preset))
  choose(initial)
}
const topicLimit = 10
function currentTopics() {
  const data = new FormData($('#create'))
  const prompts=data.getAll('prompt')
  const types=data.getAll('questionType')
  return data.getAll('title').map((title,i)=>({title,prompt:prompts[i],type:types[i]}))
}
function selectTopics() {
  const current = currentTopics()
  const builtins = [...meetQuestions,...questions,...yearQuestions,...library]
  const custom = current.filter(q=>!builtins.some(item=>sameQuestion(q,item)))
  const pool = [...custom,...builtins]
  const friendsStart = custom.length + meetQuestions.length
  const yearStart = friendsStart + questions.length
  const first = yearStart + yearQuestions.length
  const selected = new Set(current.map(q=>pool.findIndex(item=>sameQuestion(q,item))))
  const picker = document.createElement('dialog')
  picker.id='picker'
  picker.setAttribute('aria-labelledby','picker-title')
  const section = (heading,from,to)=>`<section><h3>${heading}</h3>
    ${pool.slice(from,to).map((q,i)=>{
      const index = i+from
      return `<label class="catalog-row"><input type="checkbox" value="${index}" ${selected.has(index)?'checked':''}>
        <span><b>${index>=first?(index-first+1)+'. ':''}${esc(q.title)||'Свой вопрос'}${q.type==='image'?' · Фото':''}</b>${esc(q.prompt)}</span></label>`
    }).join('')}</section>`
  picker.innerHTML=`
    <div class="spread"><h2 id="picker-title">Выберите темы</h2>
      <button type="button" class="smallbtn round" aria-label="Закрыть без изменений">${icon('close')}</button></div>
    <div class="spread picker-status"><b aria-live="polite"></b><button type="button" class="clear-all link muted">Снять все</button></div>
    <div class="catalog">${custom.length?section('Свои вопросы',0,custom.length):''}
      ${section('Знакомство',custom.length,friendsStart)}
      ${section('Для друзей',friendsStart,yearStart)}
      ${section('Новый год',yearStart,first)}
      ${groups.map((heading,i)=>section(heading,first+6*i,first+6*i+6)).join('')}
    </div>
    <button class="btn yellow wide" type="button">Применить</button>`
  const boxes = [...picker.querySelectorAll('input')]
  const applySelection = picker.querySelector('.yellow')
  const reset = picker.querySelector('.clear-all')
  const update = ()=>{
    picker.querySelector('.picker-status b').textContent='Выбрано '+selected.size+' из '+topicLimit
    for (const box of boxes) box.disabled=!box.checked && selected.size>=topicLimit
    applySelection.disabled=reset.disabled=!selected.size
  }
  picker.querySelector('.round').onclick=()=>picker.close()
  picker.onclose=()=>picker.remove()
  picker.onchange=e=>{
    const index=Number(e.target.value)
    if(e.target.checked) selected.add(index)
    else selected.delete(index)
    update()
  }
  reset.onclick=()=>{
    selected.clear()
    boxes.forEach(box=>box.checked=false)
    update()
  }
  applySelection.onclick=()=>{
    const limit=$('#limit')
    const prior=Number(limit.value)
    const all=prior===limit.options.length
    $('#topics').replaceChildren()
    selected.forEach(i=>addTopic(pool[i]))
    limit.value=all?selected.size:Math.min(prior,selected.size)
    hint()
    picker.close()
  }
  document.body.append(picker)
  update()
  picker.showModal()
}
function addTopic(q, edit=false) {
  const group = document.createElement('div')
  group.className='topic'
  group.innerHTML = `<details ${edit?'open':''}>
    <summary><span>${esc(q.title)||'Свой вопрос'}</span><span class="picture-tag" title="Вопрос-картинка" ${q.type==='image'?'':'hidden'}>${icon('image')}Фото</span>${icon('edit')}</summary>
    <div class="stack">
      <label>Тема<input required maxlength="30" name="title" value="${esc(q.title)}" placeholder="Например, Моя песня"></label>
      <label>Тип вопроса<select name="questionType">
        <option value="text">Текстовый вопрос</option>
        <option value="image" ${q.type==='image'?'selected':''}>Вопрос-картинка</option>
      </select></label>
      <p class="picture-description muted" ${q.type==='image'?'':'hidden'}>В ответ каждый загрузит одну фотографию. При открытии карточки все увидят снимок без подписи.</p>
      <label>Вопрос<textarea name="prompt" required maxlength="180" rows="3" placeholder="О чём хочется спросить друзей?">${esc(q.prompt)}</textarea></label>
      <div class="author-help">${questionHelp(q)}</div>
    </div></details>${btn('removeTopic','','link','close','aria-label="Убрать вопрос"')}`
  $('#topics').append(group)
  group.oninput=()=>{
    const title=group.querySelector('input').value
    const type=group.querySelector('select').value
    group.querySelector('.picture-tag').hidden=group.querySelector('.picture-description').hidden=type!=='image'
    group.querySelector('summary span').textContent=title || 'Свой вопрос'
    group.querySelector('.author-help').innerHTML=questionHelp({title,type,prompt:group.querySelector('textarea').value})
  }
  group.addEventListener('invalid',()=>group.querySelector('details').open=true,true)
  updateTopics()
  if (edit) group.querySelector('input').focus()
}
function updateTopics() {
  const n = $('#topics').childElementCount
  const limit = $('#limit')
  const k = Number(limit.value)===limit.options.length ? n : Math.min(Number(limit.value),n)
  limit.innerHTML = Array.from({length:n},(_,i)=>`<option value="${i+1}">${i+1===n?'Все ответы ('+n+')':(i+1)+' из '+n+', игра выберет случайно'}</option>`).join('')
  limit.value=k
  limit.onchange=hint
  $('#amount').textContent=n+' из '+topicLimit
  $('[data-do=add]').disabled=n>=topicLimit
  $('#topics').querySelectorAll('button').forEach(b=>b.disabled=n===1)
  hint()
}
function hint() {
  const k = Number($('#limit').value)
  const all = k===$('#topics').childElementCount
  $('#limit-hint').textContent = (all?'На поле попадут все ответы. ':'На поле попадёт часть ответов. ')+
    'Для шестерых это '+(k*6)+' '+plural(k*6,'карточка','карточки','карточек')+
    '. Открывать все не нужно: игроки сами выбирают темы по настроению, а закончить можно в любой момент.'
  if(!all) $('#limit-settings').open=true
}
function joinForm() {
  open('Войти в игру',`<form id="join" class="stack">
    <label>Код игры<input name="code" required pattern="[a-zA-Z]{5}" maxlength="5" title="5 латинских букв" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCDE"></label>
    <p class="muted">По коду откроется анкета. Уже заполнили её? Используйте тот же браузер для входа в игру.</p>
    ${submit('Продолжить')}</form>`)
  modal.querySelector('[name=code]').focus()
}
async function request(path,data) {
  const started=performance.now()
  const response = await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(path==='submit'?60000:10000)})
  // Anchor the shared deadline to a monotonic clock, even on a phone with
  // an incorrect date. The server alone decides which votes arrived in time.
  const serverTime=Number(response.headers.get('X-Server-Time'))
  if(serverTime) serverOffset=serverTime-(started+performance.now())/2
  if(response.status===413) throw Object.assign(new Error('Анкета слишком большая. Попробуйте выбрать снимок поменьше.'),{status:413})
  if(!response.headers.get('content-type')?.includes('application/json')) throw new Error('Сервер временно недоступен. Попробуйте ещё раз.')
  const result = await response.json()
  if(!response.ok) throw Object.assign(new Error(result.error),{status:response.status})
  return result
}
function message(e) {
  return e.status ? e.message : 'Нет связи с игрой. Проверьте подключение и повторите попытку.'
}
function remember({code,token},role='player',demo=false) {
  const asHost=role==='host'
  localStorage.setItem(asHost?hostKey(code):key(code),token)
  if(asHost && demo) localStorage.setItem('year-stories/demo/'+code,'1')
  if(asHost&&!demo) localStorage.setItem(hostIndex,[code,...myRooms()].join(','))
  if(!demo) localStorage.setItem(asHost?'year-stories/latest-host':'year-stories/latest',code)
  if(asHost) location.assign('/host/'+code)
  else {
    clearDraft()
    location.replace('/room/'+code)
  }
}
async function guard(fn) {
  if(busy) return
  busy=true
  revision++
  document.body.setAttribute('aria-busy','true')
  try { await fn() }
  catch(e) { toast(message(e)) }
  finally { busy=false; document.body.removeAttribute('aria-busy') }
}
// A local press runs alongside the request. Other screens still have the
// numbered tile on their board when the next poll brings the round.
async function showPick(cardId, response) {
  const tile = main.querySelector(`.tile[data-id="${CSS.escape(cardId)}"]`)
  if (!tile || document.hidden) return response
  const field = tile.closest('.field')
  const {top,bottom} = tile.getBoundingClientRect()
  if (top < 0 || bottom > window.innerHeight) tile.scrollIntoView({block:'center'})
  field.inert = true
  tile.classList.add('picked')
  try {
    const delay = matchMedia('(prefers-reduced-motion: reduce)').matches ? 240 : 540
    const [data] = await Promise.all([response, new Promise(done=>setTimeout(done,delay))])
    return data
  } finally {
    tile.classList.remove('picked')
    field.inert = false
  }
}
function apply(next) {
  // Old links used one key for the host and first player. Separate it on first visit.
  if(next.role==='host' && !admin) {
    localStorage.setItem(hostKey(code),token)
    if(!next.demo) {
      localStorage.setItem(hostIndex,[code,...myRooms()].join(','))
      localStorage.setItem('year-stories/latest-host',code)
    }
    localStorage.removeItem(key(code))
    location.replace('/host/'+code)
    return
  }
  const prev = state
  state=next
  const presenting=next.role!=='player'
  const phase=next.phase
  const newAward=phase==='finished' && prev?.phase==='finished' &&
    prev.finish.ceremony?.step!==next.finish.ceremony?.step
  const updated=phase!==prev?.phase || newAward
  // Другой игрок нажал кнопку. Обновляем счётчик, сохраняя фокус и
  // текущее касание на чужом телефоне до отправки его собственного голоса.
  if (!updated && prev.wifi===next.wifi && prev.voteSeconds===next.voteSeconds && phase==='vote' && prev.round.cardId===next.round.cardId &&
      prev.me?.vote===next.me?.vote && next.round.voted<next.players.length) {
    $('.counter').innerHTML=icon('people')+'Голоса · '+next.round.voted+' из '+next.players.length
    updateVoteClock()
    return
  }
  if (prev && updated) {
    $('#toast').textContent=''
    if(modal.open && (!$('#vote-settings') || phase==='finished')) modal.close()
    chime(phase==='reveal'?(next.round.surprise?[523,659,784,1047,784,1319]:[523,659,784]):phase==='finished'?[523,659,784,1047]:[659,784])
    window.scrollTo(0,0)
  }
  if (updated || prev.wifi!==next.wifi || prev.voteSeconds!==next.voteSeconds) {
    const photo=next.round && next.questions[next.round.q].type==='image'
    const title={lobby:'Подготовка',board:'Игровое поле',vote:photo?'Чьё фото?':'Кто это написал?',suspense:'Коллективное заблуждение',reveal:photo?'Автор фото':'Автор ответа',bonus:'Бонусный вопрос',finished:'Итоги игры'}
    document.title=title[phase]+' · Вот ты кто!'
    document.body.classList.toggle('shared',presenting)
    document.body.classList.toggle('hosting',next.role==='host')
    document.body.classList.add('in-game')
    $('#session').innerHTML = screen ? '<span class="pill">Общий экран</span>' :
      admin ? `<span class="pill host-label">${icon('screen')} Ведущий</span>${next.demo?'<a href="/" class="link"><span>Выйти<span class="demo-tail"> из демо</span></span></a>':''}` :
      `<span class="identity">${esc(next.players.find(p=>p.id===next.me.id).name)}</span>`
    if(next.role==='host' && phase!=='finished' && Number.isInteger(next.voteSeconds)) {
      $('#session').insertAdjacentHTML('beforeend',btn('voteSettings',
        `<span>Таймер</span>${next.voteSeconds} с`,'smallbtn timer-settings','time',
        `aria-haspopup="dialog" aria-label="Таймер на следующие карточки, ${next.voteSeconds} с"`))
    }
    if(admin && (next.wifi || next.wifi===false && phase!=='lobby' && phase!=='finished')) {
      $('#session').insertAdjacentHTML('beforeend', btn(next.wifi?'wifiOff':'wifiOn',
        next.wifi?'Закрыть доступ':'Открыть доступ по Wi-Fi','link wifi', 'devices'))
    }
    if (phase!=='lobby' && !presenting) clearDraft()
  }
  if(phase==='lobby') {
    if(presenting) {
      if(updated) main.innerHTML=lobby(next)
      $('#roster').innerHTML=roster(next)
      if (updated || prev.joinUrl!==next.joinUrl || prev.wifi!==next.wifi) $('#invitation').innerHTML=invite(next)
    } else {
      const ready=next.players.find(p=>p.id===next.me.id).ready
      if (ready && !$('.received')) {
        clearDraft()
        main.innerHTML=waiting(next)
        window.scrollTo(0,0)
      } else if(!ready && !$('#answers')) showQuestionnaire(next)
    }
  } else {
    main.innerHTML = phase==='board'?board(next):phase==='finished'?final(next,screen):
      stage(next,demoPick?.cardId===next.round.cardId?demoPick.choice:undefined)
    if(prev?.phase==='board' && phase==='vote') main.querySelector('.story')?.classList.add('opening')
    if(phase==='reveal' && next.round.surprise && (updated || prev?.round?.cardId!==next.round.cardId)) {
      main.querySelector('.bonus-splash')?.classList.add('play')
    }
    const last=admin?'year-stories/latest-host':'year-stories/latest'
    if(!screen && phase==='finished' && !awarding(next)) {
      if(localStorage.getItem(last)===code) localStorage.removeItem(last)
    }
  }
  updateVoteClock()
  clearTimeout(demoTimer)
  if(admin && next.demo && phase==='bonus' && !Object.hasOwn(next.round.quiz,'guess')){
    const cardId=next.round.cardId
    demoTimer=setTimeout(()=>act('demoGuess',{cardId}),3500)
  }
  if(updated && (phase==='reveal'||phase==='finished')) celebrate()
}
function awarding(s) {
  const c=s?.finish?.ceremony
  return c && c.step<=c.total
}
function celebrate() {
  if(matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const burst=document.createElement('div')
  burst.className='confetti'
  burst.setAttribute('aria-hidden','true')
  for(let n=0;n<36;n++) {
    const strip=document.createElement('i')
    strip.className='tone'+n%6
    strip.style.left=(Math.random()*100)+'%'
    strip.style.animationDelay=(Math.random()*.48)+'s'
    strip.style.setProperty('--shift',(Math.random()*160-80)+'px')
    burst.append(strip)
  }
  document.body.append(burst)
  setTimeout(()=>burst.remove(),2200)
}
function voteLeft() {
  return state?.phase==='vote' && Number.isFinite(state.round.voteEndsAt)
    ? state.round.voteEndsAt-serverOffset-performance.now() : Infinity
}
function updateVoteClock() {
  clearTimeout(voteTick)
  const left=voteLeft()
  if(gone || !Number.isFinite(left)) return
  const seconds=Math.max(0,Math.ceil(left/1000))
  const time=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')
  for(const clock of document.querySelectorAll('.vote-clock')) {
    const digits=clock.querySelector('b')
    if(digits.textContent!==time) digits.textContent=time
    clock.classList.toggle('urgent',seconds<=5)
  }
  $('.ballot').inert=seconds===0
  if(seconds>0) voteTick=setTimeout(updateVoteClock,left-(seconds-1)*1000+5)
}
async function poll() {
  clearTimeout(timer)
  if (gone) return
  if (busy) {timer=setTimeout(poll,600);return}
  const current = revision
  try {
    const data=await request('state',{code,token})
    if(current!==revision) return
    $('#network').hidden=true
    const serial=JSON.stringify(data)
    if (serial!==lastSync) {
      if (state?.phase==='board' && data.phase==='vote') {
        await guard(()=>showPick(data.round.cardId))
      }
      apply(data)
      lastSync=serial
    } else if(data.phase==='vote') updateVoteClock()
  } catch(e) {
    if(current!==revision) return
    if(e.status===401 || e.status===404) {
      gone=true
      clearTimeout(voteTick)
      $('#network').hidden=true
      if(!screen) {
        localStorage.removeItem(admin?hostKey(code):key(code))
        if(!admin) clearDraft()
      }
      if (modal.open) modal.close()
      main.innerHTML=`<section class="solo panel stack"><h2>${esc(e.message)}</h2><a href="/" class="btn">На главную</a></section>`
      return
    }
    $('#network').hidden=false
    if(!(e instanceof TypeError || e.name==='TimeoutError' || e.status)) console.error(e)
  } finally {
    if(!gone) schedulePoll()
  }
}
function schedulePoll() {
  clearTimeout(timer)
  const done=state?.phase==='finished' && !awarding(state)
  if(done && !state.wifi) return
  // The host and the phones reach suspense at different points in their
  // polling cycle. Request the answer at the same server deadline.
  const delay=state?.phase==='suspense'?state.round.waitMs+25:
    done?10000:document.hidden?15000:state?.phase==='lobby'?1900:1100
  const left=voteLeft()
  timer=setTimeout(poll,left>0?Math.min(delay,left+50):delay)
}
function act(type,params={}) {
  return guard(async()=>{
    const response = request('action',{code,token,type,...params})
    let data
    try {
      data=type==='pick' ? await showPick(params.cardId,response) : await response
    } catch(e) {
      if(e.status!==409 || state?.phase!=='vote') throw e
      // The deadline or a manual reveal may have just overtaken this tap.
      demoPick=undefined
      data=await request('state',{code,token})
      if(data.phase==='vote' && data.round.cardId===params.cardId) throw e
    }
    lastSync=JSON.stringify(data)
    if(modal.open) modal.close()
    apply(data)
    if(type==='setVoteSeconds') toast(`Таймер сохранён · ${data.voteSeconds} с`,2000)
    if(data.phase==='vote' || data.phase==='suspense' || data.phase==='finished') schedulePoll()
  })
}
function setWifi(enabled) {
  return guard(async()=>{
    await request('wifi',{code,token,enabled})
    const data=await request('state',{code,token})
    lastSync=JSON.stringify(data)
    if(modal.open) modal.close()
    apply(data)
  })
}
// Store photos separately so editing a few words never rewrites megabytes.
// The server receives a single submission, even for a mixed questionnaire.
let photoDB
function photoDraft(id,operation,photos) {
  photoDB ??= new Promise((resolve,reject)=>{
    const request=indexedDB.open('story-party-drafts',1)
    request.onupgradeneeded=()=>request.result.createObjectStore('pictures')
    request.onsuccess=()=>resolve(request.result)
    request.onerror=request.onblocked=()=>reject(new Error('Не удалось открыть хранилище'))
  })
  return photoDB.then(db=>new Promise((resolve,reject)=>{
    const tx=db.transaction('pictures',operation==='get'?'readonly':'readwrite')
    const store=tx.objectStore('pictures')
    const key=draftKey+'/'+id
    const result=operation==='put'?store.put(photos,key):store[operation](key)
    tx.oncomplete=()=>resolve(result.result)
    tx.onabort=tx.onerror=()=>reject(tx.error)
  }))
}
function clearDraft() {
  const draft=readDraft()
  if(draft?.pictures) photoDraft(draft.submissionId,'delete').catch(()=>{})
  localStorage.removeItem(draftKey)
}
function draftWarning() {
  const note=$('.draft-note')
  if(note) note.textContent='Браузер не смог сохранить весь черновик. Отправьте ответы до закрытия страницы.'
}
function readDraft() {
  try {
    const draft=JSON.parse(localStorage.getItem(draftKey))
    if (draft && Array.isArray(draft.answers) && draft.id===state?.me?.id) return draft
  } catch {}
}
function updateMeter() {
  const fields=[...$('#answers').querySelectorAll('[name=answer]')]
  let filled=0
  fields.forEach((field,i)=>{
    const done=Boolean(field.value.trim())
    if(done) filled++
    if(field.type!=='hidden') {
      field.setCustomValidity(!done && field.value ? 'Добавьте пару слов.' : '')
      field.nextElementSibling.textContent=field.value.length>119?field.value.length+' / 160':''
    }
    $('.meter').children[i].classList.toggle('filled',done)
  })
  $('#filled').textContent='Готово '+filled+' из '+fields.length
}
function showQuestionnaire(info,draft=readDraft()) {
  submissionId=draft?.submissionId || Array.from(crypto.getRandomValues(new Uint8Array(32)),
    byte=>byte.toString(16).padStart(2,'0')).join('')
  document.title='Анкета · Вот ты кто!'
  document.body.classList.add('in-game')
  if(!info.me) $('#session').innerHTML=`<span class="pill">Игра ${esc(code)}</span>`
  main.innerHTML=questionnaire(info,draft||info.me)
  setupPhotoFields($('#answers'),draft?.answers)
  if(!info.me && draft?.name) $('#answers [name=name]').value=draft.name
  updateMeter()
}
function saveDraft(pending=false,photoChanged=false) {
  const data=new FormData($('#answers'))
  const draft={submissionId, id:state?.me?.id, name:data.get('name'), answers:data.getAll('answer'), pending}
  const pictures={}
  const answers=draft.answers.slice()
  for (const field of $('#answers').querySelectorAll('[data-photo-index]')) {
    const i=field.dataset.photoIndex
    if(answers[i]) pictures[i]=answers[i]
    answers[i]=''
  }
  const hasPhotos=Object.keys(pictures).length>0
  try {
    localStorage.setItem(draftKey,JSON.stringify({...draft,answers,pictures:hasPhotos}))
    if(photoChanged) photoDraft(submissionId,hasPhotos?'put':'delete',pictures).catch(draftWarning)
  } catch { draftWarning() }
  return draft
}
function pageNotice(title,text,action='<a href="/" class="btn">На главную</a>') {
  main.innerHTML=`<section class="solo panel stack"><h2>${esc(title)}</h2><p>${esc(text)}</p>${action}</section>`
}
async function loadForm() {
  main.innerHTML='<div class="solo">Открываем анкету…</div>'
  try {
    const info=await request('form',{code})
    const draft=readDraft()
    let failed=false
    if(draft?.pictures) {
      const saved=await photoDraft(draft.submissionId,'get').catch(()=>null)
      failed=!saved
      info.questions.forEach((q,i)=>{
        if(q.type==='image') draft.answers[i]=saved?.[i]||''
      })
    }
    if (info.phase!=='lobby'||info.full) {
      // A server response may have been lost just before the host started.
      if(draft?.pending) {
        try {
          const result=await request('submit',{code,...draft})
          remember(result)
          return
        } catch(e) { if(!e.status) throw e }
      }
      const title=info.phase==='finished'?'Игра завершена':info.phase!=='lobby'?'Игра уже началась':'Все места заняты'
      pageNotice(title,'Приём анкет закрыт. Уже отвечали? Откройте ссылку в браузере, где заполняли анкету.')
    } else {
      showQuestionnaire(info,draft)
      if(failed) $('#answer-error').textContent='Черновик фотографий не открылся. Выберите снимки ещё раз.'
    }
  } catch(e) {
    pageNotice('Не удалось открыть анкету',message(e),btn('retry','Попробовать снова')+'<a class="link" href="/">На главную</a>')
  }
}
async function sendForm(form) {
  const error=$('#answer-error')
  error.textContent=''
  $('#name-error').textContent=''
  if(!token && localStorage.getItem(key(code))) return location.reload()
  if(!validatePhotoFields(form)) return
  const draft=saveDraft(true)
  const fields=[...form.elements]
  fields.forEach(field=>field.disabled=true)
  form.setAttribute('aria-busy','true')
  const submitButton=form.querySelector('button[type=submit]')
  const previous=submitButton.innerHTML
  submitButton.textContent=form.querySelector('.photo-field')?'Отправляем ответы и фото…':'Отправляем…'
  try {
    if(token) {
      // An unfinished questionnaire in a room created by an earlier release.
      const data=await request('action',{code,token,type:'answers',answers:draft.answers,ready:true})
      lastSync=JSON.stringify(data)
      apply(data)
    } else {
      remember(await request('submit',{code,name:draft.name,answers:draft.answers,submissionId}))
    }
  } catch(e) {
    fields.forEach(field=>field.disabled=false)
    form.removeAttribute('aria-busy')
    submitButton.innerHTML=previous
    if(e.status && /имя/i.test(e.message) && form.elements.name) {
      $('#name-error').textContent=message(e)
      form.elements.name.focus()
      form.elements.name.scrollIntoView({block:'center'})
    } else {
      error.textContent=message(e)
      error.scrollIntoView({block:'center'})
    }
  }
}
document.addEventListener('input',e=>{
  if(e.target.form?.id==='vote-settings') return highlightSeconds(e.target)
  if(e.target.form?.id!=='answers') return
  $('#answer-error').textContent=''
  if(e.target.name==='name') $('#name-error').textContent=''
  updateMeter()
  saveDraft(false,e.target.type==='hidden')
})
document.addEventListener('submit',e=>{
  e.preventDefault()
  const form=e.target
  const d=new FormData(form)
  if(form.id==='vote-settings') act('setVoteSeconds',{seconds:Number(d.get('seconds'))})
  if(form.id==='answers') guard(()=>sendForm(form))
  if(form.id==='join') guard(async()=>{
    const c=d.get('code').toUpperCase()
    if(!isCode(c)) throw Object.assign(new Error('Введите пять латинских букв.'),{status:400})
    if(!localStorage.getItem(key(c))) await request('form',{code:c})
    location.assign('/room/'+c)
  })
  if(form.id==='create') guard(async()=>{
    const qs=currentTopics()
    remember(await request('create',{questions:qs,storiesPerPlayer:Number(d.get('limit')),surprises:d.has('surprises')}),'host')
  })
})
async function copyField(selector) {
  const input=$(selector)
  try {
    await navigator.clipboard.writeText(input.value)
    toast('Ссылка скопирована')
  } catch {
    input.focus(); input.select()
    try {if(document.execCommand('copy')) {toast('Ссылка скопирована');return}} catch {}
    toast('Скопируйте выделенную ссылку')
  }
}
async function transfer() {
  if(!document.body.hasAttribute('data-guest') && ['127.0.0.1','localhost'].includes(new URL(state.joinUrl).hostname)) {
    open('Игра на этом компьютере','<p>Для перехода на телефон попросите ведущего открыть доступ по Wi-Fi. Затем снова нажмите «Играть с другого устройства».</p>')
    return
  }
  const {ticket}=await request('transfer',{code,token})
  const url=state.joinUrl+'#join='+ticket
  open('Вход на другом устройстве',ticketView(url))
}
async function redeem(ticket) {
  history.replaceState(null,'',location.pathname)
  if(token) {
    pageNotice('На этом устройстве уже есть игрок','Откройте личную ссылку в другом браузере или продолжите со своим профилем.',
      btn('retry','Продолжить игру'))
    return
  }
  main.innerHTML='<div class="solo">Подключаемся к игре…</div>'
  try {
    remember(await request('redeem',{code,ticket}))
  } catch(e) {
    pageNotice('Не получилось войти',message(e))
  }
}
document.addEventListener('error',e=>{
  if(e.target.matches?.('.round-photo img')) {
    const button=e.target.closest('button')
    button.hidden=true
    button.nextElementSibling.hidden=false
  }
},true)
document.addEventListener('click',e=>{
  const button=e.target.closest('[data-do]')
  if (!button || button.disabled) return
  const {do:action,id,value}=button.dataset
  const cardId=state?.round?.cardId
  switch(action) {
    case 'voteSettings':voteSettings();break
    case 'chooseSeconds': {
      const input=button.form.elements.seconds
      input.value=value
      highlightSeconds(input)
      break
    }
    case 'sound':
      sound=!sound
      localStorage.setItem('year-stories/sound',sound?'1':'0')
      chime([523,659,784])
      soundLabel()
      break
    case 'help': {
      const move=state?.me && !state.me.answers && state.phase!=='finished'
      open('Как играть',(move?btn('transfer','Играть с другого устройства','link','devices'):'')+rules+btn('close','Всё понятно','yellow wide'))
      break
    }
    case 'close':modal.close();break
    case 'enlargePhoto':
      open('Фотография',`<button type="button" class="photo-viewer" data-do="close" aria-label="Закрыть фотографию"><img src="${esc(button.querySelector('img').src)}" alt="Фотография участника крупным планом"></button>`)
      if($('.vote-clock')) $('#modal-heading').after($('.vote-clock').cloneNode(true))
      break
    case 'retryPhoto': {
      const photo=button.previousElementSibling
      const img=photo.querySelector('img')
      button.hidden=true
      photo.hidden=false
      img.src=img.src
      break
    }
    case 'create':setup(value);break
    case 'join':joinForm();break
    case 'retry':location.reload();break
    case 'myGames':showGames();break
    case 'demo':guard(async()=>remember(await request('create',{demo:true,questions}),'host',true));break
    case 'catalog':selectTopics();break
    case 'add':addTopic({title:'',prompt:''},true);break
    case 'removeTopic':button.closest('.topic').remove(); updateTopics();break
    case 'preview':open('Вопросы анкеты',preview(state));break
    case 'copy':copyField('#invite-url');break
    case 'copyTicket':copyField('#ticket-url');break
    case 'transfer':guard(transfer);break
    case 'wifiOn':setWifi(true);break
    case 'wifiOff':
      confirmAction('Закрыть доступ по Wi-Fi?','Телефоны отключатся от игры. Ответы и счёт сохранятся.','Закрыть доступ','wifiOffYes');break
    case 'wifiOffYes':setWifi(false);break
    case 'remove':
      confirmAction('Убрать игрока?',esc(state.players.find(p=>p.id===id).name)+' покинет комнату вместе со своими ответами.','Убрать','removeYes',`data-id="${id}"`);break
    case 'removeYes':act('remove',{playerId:id});break
    case 'start':
      confirmAction('Все в сборе?',`В игре ${state.players.length} ${plural(state.players.length,'участник','участника','участников')}. После старта отправить новую анкету уже не получится.`,'Начать игру','startYes');break
    case 'startYes':act('start');break
    case 'pick':act('pick',{cardId:id});break
    case 'predictFriend':
    case 'predictBack': {
      const listing=action==='predictFriend'
      $('#predict-options').hidden=listing
      $('#predict-friends').hidden=!listing
      $(listing?'#predict-friends button':'[data-do=predictFriend]').focus({preventScroll:true})
      break
    }
    case 'vote': {
      const bet=!state.me.isAuthor && Boolean($('#bet')?.checked)
      act('vote',{cardId,choice:value,bet})
      break
    }
    case 'reveal':act('reveal',{cardId});break
    case 'demoVote':demoPick={cardId,choice:value};act('reveal',{cardId});break
    case 'force':
      confirmAction('Показать автора сейчас?','Те, кто ещё не проголосовал, пропустят эту карточку.','Раскрыть','forceYes');break
    case 'forceYes':act('reveal',{cardId,force:true});break
    case 'bonus':act('bonus',{cardId});break
    case 'guess':act('guess',{cardId,choice:Number(value)});break
    case 'showAnswer':act('guess',{cardId,choice:null});break
    case 'demoGuess':act('demoGuess',{cardId});break
    case 'next':act('next',{cardId});break
    case 'finish':{
      const {extra,topics,attempts}=state.finish
      if(!extra) confirmAction('Подвести итоги?',`У всех поровну попыток угадать автора — по ${attempts[0]}. Ответы на закрытых карточках останутся в секрете.`,'Завершить игру','finishYes')
      else if(topics) confirmAction('Закончить сейчас?','У игроков пока разное число попыток. Сохраним текущий счёт с учётом ставок и бонусов.','Завершить игру','finishYes')
      else open('Пора подводить итоги?',`<p>Откроем карточки тех, чьи ответы выпадали реже? Тогда у всех будет поровну попыток угадать автора.</p>
        ${btn('balance','Ещё '+extra+' '+plural(extra,'карточка','карточки','карточек')+' и финал','yellow wide','star')}
        ${btn('finishYes','Завершить сейчас','link')}`)
      break
    }
    case 'balance':act('balance');break
    case 'finishYes':act('finish');break
    case 'award':
    case 'allAwards':act('award',{step:Number(value),all:action==='allAwards'});break
  }
})
modal.addEventListener('close',()=>modal.replaceChildren())
window.addEventListener('hashchange',()=>{
  if(mode==='room' && location.hash.startsWith('#join=')) location.reload()
  if(!mode) openPresetLink()
})
function openPresetLink() {
  if(location.hash==='#demo' && $('[data-do=demo]')) {
    // Быстрый ответ до загрузки страницы может заменить главную в истории.
    if(document.readyState!=='complete') {
      window.addEventListener('load',()=>{
        if(location.hash==='#demo') openPresetLink()
      },{once:true})
      return
    }
    // Убираем якорь, чтобы кнопка «Назад» не запускала новое демо.
    history.replaceState(null,'',location.pathname)
    return $('[data-do=demo]').click()
  }
  const set=presets.find(p=>'#'+p.id===location.hash)
  if(set && $('[data-do=create]')) setup(set.id)
}
if(!code || !['screen','room','host'].includes(mode)) {
  showHome()
  if(location.pathname==='/') openPresetLink()
  window.addEventListener('pageshow',e=>{
    if(!e.persisted) return
    if(modal.open) modal.close()
    showHome()
    icons()
  })
  window.addEventListener('storage',e=>{
    if([hostIndex,'year-stories/latest','year-stories/latest-host'].includes(e.key)) {
      showHome()
      icons()
    }
  })
}
else if(!isCode(code)) pageNotice('Проверьте ссылку','Код игры состоит из пяти латинских букв.')
else if(mode==='room' && location.hash.startsWith('#join=')) redeem(location.hash.slice(6))
else if(admin && !token) main.innerHTML='<section class="solo panel stack"><h2>Экран ведущего</h2><p>Откройте эту страницу в браузере, где создали игру. Для участия с телефона зайдите по коду комнаты.</p><a class="btn" href="/">На главную</a></section>'
else if (!screen && !token) {
  loadForm()
  window.addEventListener('storage',e=>{if(e.key===key(code) && e.newValue) location.reload()})
  window.addEventListener('pageshow',e=>{if(e.persisted && localStorage.getItem(key(code))) location.reload()})
}
else {
  main.innerHTML='<div class="solo">Открываем игру…</div>'
  poll()
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){revision++;poll()}})
}
icons()
