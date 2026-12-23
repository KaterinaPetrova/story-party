import { icon, esc, btn, avatar, plural, library, sameQuestion, yearQuestion } from './ui.js'
import { medal } from './medals.js'

const host = s=>s.role==='host'
const player = (s,id)=>s.players.find(p=>p.id===id)
const name = (s,id)=>esc(player(s,id).name)
const progress = s=>s.cards.filter(c=>c.used).length
const signedScore = n=>n<0?'−'+Math.abs(n):String(n)
const points = n=>signedScore(n)+' '+plural(Math.abs(n),'очко','очка','очков')

function scores(s) {
  const sorted=[...s.players].sort((a,b)=>b.score-a.score)
  let place=0
  const finished=s.phase==='finished'
  return `<div class="standings panel stack"><h3>${icon('trophy')} Счёт</h3><div class="list">${sorted.map((p,i)=>{
    if(!i||p.score!==sorted[i-1].score) place=i+1
    const bonus=p.bonusScore||0
    const forecasts=p.predictionScore||0
    const stories=p.correctGuesses ?? p.score-bonus-forecasts
    const attempts=s.finish.attempts[s.players.indexOf(p)]
    const bets=p.betsUsed?` · Удачных ставок ${p.betsWon} из ${p.betsUsed}`:''
    const extras=[forecasts?'Прогнозы +'+forecasts:'',bonus||finished&&s.surprises?'Бонусы +'+bonus:''].filter(Boolean)
    if(finished) extras.unshift(`Угадано ${stories} из ${attempts}${bets}`)
    const detail=extras.join(' · ')
    return `<div class="person"><span class="rank">${place}</span>${avatar(s,p)}<span class="name">${esc(p.name)}${s.me?.id===p.id&&!s.demo?' (вы)':''}${detail?`<small class="score-detail">${detail}</small>`:''}</span><b>${signedScore(p.score)}</b></div>`
  }).join('')}</div></div>`
}
export function board(s) {
  const canPick=s.turnId===s.me?.id||host(s)
  const {topics,extra}=s.finish
  const rows=s.questions.map((q,i)=>{
    const cards=s.cards.filter(c=>c.q===i)
    if(!cards.length || (topics && !topics.includes(i))) return ''
    return `<section class="row"><h3>${q.type==='image'?icon('image')+' ':''}${esc(q.title)}</h3><div class="tiles">${cards.map((c,index)=>
      `<button class="tile tone${i%6} ${c.used?'used':''}" data-do="pick" data-id="${c.id}" aria-label="${esc(q.title)}, карточка ${index+1}${c.used?', сыграна':''}" ${canPick&&!c.used?'':'disabled'}>${c.used?icon('check'):index+1}</button>`
    ).join('')}</div></section>`
  }).join('')
  const mine = s.turnId===s.me?.id
  return `<div class="page field ${s.questions.length>7?'many ten':s.questions.length>4?'many':''}"><div class="spread"><h1>${topics?'Последние истории':'Игровое поле'}</h1><span class="pill">${topics?'До финала '+extra:'Открыто '+progress(s)+' из '+s.cards.length}</span></div>
  <div class="playarea"><div class="stack">
  ${topics?'<div class="hint">Остались темы, которые помогут дать каждому поровну попыток угадать автора. После последней истории игра подведёт итоги.</div>':host(s)&&s.demo&&!progress(s)?'<div class="hint"><b>Вы ведёте демо.</b> Откройте любую карточку. Четверо игроков голосуют автоматически.</div>':''}
  <div class="turn">${avatar(s,player(s,s.turnId))}<b>${mine?'Ваш ход':('Ходит '+name(s,s.turnId))}</b>${canPick?`<span>${mine?'Выберите карточку':s.demo?'Откройте карточку за игрока':'Игрок выбирает на телефоне. Вы можете открыть карточку по его просьбе.'}</span>`:''}</div>
  <div class="board">${rows}</div>
  ${host(s)&&progress(s)?`<div class="line">${btn('finish','Подвести итоги','link','trophy')}${!extra?'<span class="muted">У всех поровну попыток угадать автора</span>':''}</div>`:''}
  </div>${scores(s)}</div></div>`
}
function betSwitch(left) {
  if(left===undefined) return ''
  if(!left) return '<span class="muted">Все 3 ставки использованы. За верный ответ +1.</span>'
  return `<label class="line bet-switch">
    <input id="bet" type="checkbox" role="switch" aria-label="Я тебя знаю!" aria-describedby="bet-count bet-odds">
    <span class="bet-info">
      <span class="bet-title">Я тебя знаю! <small id="bet-count">Осталось ${left} из 3</small></span>
      <span id="bet-odds">Угадаете <b>+2</b> · Ошибётесь <b>−1</b></span>
    </span>
  </label>`
}

function namesForVote(s) {
  return `<div class="choices">${s.players.filter(p=>p.id!==s.me.id).map(p=>btn('vote',avatar(s,p)+'<span class="name">'+esc(p.name)+'</span>','','',`data-value="${p.id}"`)).join('')}</div>`
}

function forecast(s,choice,authorId) {
  if(typeof choice==='number') return String(choice)
  return choice===authorId?'«Меня угадают»':name(s,choice)
}

function predictionControls(s) {
  return `<div class="prediction center stack">
    <h3>Подставь друга</h3>
    <p>Чьё имя выберут чаще всего?</p>
    <div id="predict-options" class="line">
      ${btn('vote','Меня угадают','yellow','',`data-value="${s.me.id}"`)}
      ${btn('predictFriend','Выберут другого','lilac','arrow')}
    </div>
    <div id="predict-friends" class="center stack" hidden>
      ${namesForVote(s)}
      ${btn('predictBack','Назад к выбору','link muted')}
    </div>
    <span class="muted">Угадаете лидера — получите +1. При ничьей — 0.</span>
  </div>`
}

function vote(s) {
  const {me,players,round}=s
  const photo=s.questions[round.q].type==='image'
  const waiting=players.length-round.voted
  let choices=''
  if(s.role!=='player') choices=`<h2>${photo?'Чьё фото?':'Чья история?'}</h2>${s.demo?'<p>В демо игроки голосуют автоматически.</p>':waiting?'<p>Голосуйте на своих телефонах.</p>':''}`
  else {
    if(me.vote!==undefined) choices=`<div class="voted">${icon('check')} ${me.isAuthor?'Ваш прогноз — '+forecast(s,me.vote,me.id):'Ваш выбор — '+name(s,me.vote)}</div>
      ${me.bet?`<p class="bet-accepted">Ставка «Я тебя знаю!» принята. Осталось ${me.betsLeft} из 3.</p>`:''}`
    else if(me.isAuthor) choices=`<span class="pill">${photo?'Это ваше фото!':'Это ваша история!'}</span>${predictionControls(s)}`
    else choices=`<h3>${photo?'Кто прислал фото?':'Кто это написал?'}</h3>
      ${betSwitch(me.betsLeft)}
      ${namesForVote(s)}`
  }
  return `<section class="center stack ballot">${choices}
    <div class="counter" role="status">${icon('people')}${waiting?'Голоса':'Все проголосовали'} · ${round.voted} из ${players.length}</div>
    ${host(s)?waiting?btn('force','Не ждать остальных','link muted'):btn('reveal','Раскрыть автора','red','star'):!waiting?'<p class="muted">Ведущий сейчас откроет имя</p>':''}
  </section>`
}
function suspense(s) {
  const {count,total,playerId}=s.round.mistake
  return `<div class="page suspense"><section class="panel center stack tone1" role="status">
    <span class="pill">Коллективное заблуждение</span>
    <p>${count} из ${total} думают, что это…</p>
    <h1>${name(s,playerId)}</h1>
    <span class="thinking" aria-hidden="true"><i></i><i></i><i></i></span>
  </section></div>`
}
function predictionResult(s) {
  const {round:r}=s
  if(r.prediction===undefined) return ''
  if(typeof r.prediction==='number') return `<br><span class="muted">Прогноз автора — ${r.prediction}. Угадали — ${r.correct.length}.</span>`
  const label=s.me?.isAuthor?'Ваш прогноз':'Прогноз автора'
  const result=r.predictionAwarded?'Точно! +1 очко':r.predictionTie?'Ничья, 0 очков':
    r.voted===1?'Нет голосов, 0 очков':'Мимо, 0 очков'
  return `<br><span class="prediction-result">${label} — ${forecast(s,r.prediction,r.authorId)}. <b>${result}</b></span>`
}

function reveal(s) {
  const {round:r,me}=s
  const p=player(s,r.authorId)
  const topic=s.questions[r.q]
  const followup=yearQuestion(topic)?.followup || library.find(item=>sameQuestion(item,topic))?.followup || new Map([
    ['Советую всем','Как вы это открыли?'],
    ['Стоп-кадр','Что случилось за минуту до этого?'],
    ['Маленькая радость','Как это стало вашей привычкой?'],
    ['До сих пор тепло','А тот человек знает, как много это для вас значило?'],
    ['Удачная покупка','Что в ней оказалось таким классным?'],
    ['Хоть кино снимай','В какой момент вы поняли, что всё пошло не по плану?'],
    ['Тихая победа','Кому первому хотелось об этом рассказать?'],
    ['Дай почитать','Кому из нас вы бы её подарили?'],
    ['Звучит как я','Откуда взялась эта фраза?'],
    ['Поворот сюжета','А с чего всё началось?'],
    ['На повторе','Куда вас переносит эта песня?'],
    ['Новая привычка','Что помогло не бросить?']
  ]).get(s.questions[r.q].title)||'Что было дальше?'
  const bets=r.bets||[]
  const list=ids=>ids.map(id=>name(s,id)).join(', ')
  const ordinary=list(r.correct.filter(id=>!bets.includes(id)))
  const won=list(bets.filter(id=>r.correct.includes(id)))
  const lost=list(bets.filter(id=>!r.correct.includes(id)))
  const outcomes=[
    !r.correct.length && 'Никто не угадал',
    ordinary && 'Угадали <b>+1</b> — '+ordinary,
    won && 'Ставка сыграла <b>+2</b> — '+won,
    lost && !r.mistake && 'Ставка не сыграла <b>−1</b> — '+lost
  ].filter(Boolean).join('<br>')
  let result=''
  if(me?.isAuthor) result=topic.type==='image'?'Это ваше фото':'Это ваша история'
  else if(me?.bet) result=r.correct.includes(me.id)?'Ставка сыграла! +2 очка':'В этот раз мимо. −1 очко'
  else if(me) result=r.correct.includes(me.id)?'Вы угадали! +1 очко':me.vote===undefined?'Вы пропустили голосование':'В этот раз мимо'
  const twist=r.mistake
  const prompt=twist?`${name(s,twist.playerId)}, почему друзья подумали на вас?`:'Слово автору! '+esc(followup)
  return `<section class="center stack ballot">
    ${twist?`<p class="twist">${twist.count} из ${twist.total} выбрали имя «${name(s,twist.playerId)}»</p>`:''}
    <div class="author">${twist?'<span>А это вообще-то…</span>':''}${avatar(s,p)}${esc(p.name)}</div>
    ${result?`<strong>${result}</strong>`:''}
    <p>${outcomes}${predictionResult(s)}</p>
    <p class="storycall">${prompt}</p>
    ${r.surprise?`<div class="bonus"><h3>${icon('gift')} ${me?.id===s.turnId?'Ваш бонусный вопрос!':name(s,s.turnId)+', у вас бонусный вопрос!'}</h3>
      ${host(s)?btn('bonus','Открыть вопрос','yellow'): '<p>Ведущий откроет его после рассказа.</p>'}</div>`:''}
    ${host(s)?r.surprise?btn('next','Пропустить вопрос','link muted'):nextButton(s):''}
  </section>`
}
const nextButton = s=>btn('next',progress(s)===s.cards.length||s.finish.last?'К итогам':'Вернуться на поле','yellow','arrow')
function quiz(s) {
  const q=s.round.quiz
  const answered=Object.hasOwn(q,'guess')
  const mine=s.me?.id===s.turnId
  const canAnswer=mine&&!answered
  const result=q.guess===null?'Разгадка':q.guess===q.correct?'Верно!':'Вот как было на самом деле'
  const credit=s.round.bonusAwarded?(mine?'Вам +1 очко':name(s,s.turnId)+' получает +1 очко'):'0 очков'
  return `<div class="page stage quiz">
    <div class="spread"><h1>${icon('gift')} Бонусный вопрос</h1><span class="pill">${answered?(s.round.bonusAwarded?'+1 очко':'0 очков'):'За верный ответ +1'}</span></div>
    <section class="panel stack">
      <p class="tagline">${mine?'Ваш вопрос':'Отвечает '+name(s,s.turnId)}</p>
      <h2>${esc(q.question)}</h2>
      ${(canAnswer||answered)?`<div class="options">${q.options.map((option,i)=>{
        const right=q.correct===i, guessed=q.guess===i
        const style=right?'right':guessed?'miss':''
        const label=`<span class="index tone${i}">${'АБВ'[i]}</span><span class="name">${esc(option)}</span>
          ${right?icon('check'):guessed?icon('close'):''}`
        return canAnswer?`<button class="btn option" data-do="guess" data-value="${i}">${label}</button>`:
          `<div class="answer-option option ${style}">${label}</div>`
      }).join('')}</div>`:''}
      ${answered?`<div class="explanation" role="status"><h3>${result}${s.round.bonusAwarded?' '+credit:''}</h3><p>${esc(q.detail)}</p>
        <a class="link muted" target="_blank" rel="noopener noreferrer" href="${esc(q.source)}">${esc(q.outlet)} ↗</a></div>`:
        `<p class="muted">${s.demo?'Игрок выбирает ответ автоматически…':!mine?'Ждём ответа с телефона игрока.':'Выберите один вариант.'}</p>`}
    </section>
    ${host(s)?`<div class="line quiz-actions">${answered?nextButton(s):s.demo?btn('demoGuess','Показать ответ игрока','yellow'):btn('showAnswer','Открыть ответ без очков','link muted')+btn('next','Пропустить','link muted')}</div>`:''}
  </div>`
}
export function stage(s) {
  if(s.phase==='suspense') return suspense(s)
  if(s.phase==='bonus') return quiz(s)
  const r=s.round, q=s.questions[r.q]
  const photo=q.type==='image'
  const content=photo?`<button class="round-photo" type="button" data-do="enlargePhoto" aria-label="Увеличить фотографию">
      <img src="/api/photo/${encodeURIComponent(s.code)}/${encodeURIComponent(r.cardId)}" alt="Фотография участника">
      <span>${icon('zoom')}</span></button>
      <button class="link photo-retry" type="button" data-do="retryPhoto" hidden>Загрузить снимок ещё раз</button>`:
    `<h2 class="${r.answer.length>85?'long':''}">«${esc(r.answer)}»</h2>`
  return `<div class="page stage${photo?' photo-stage':''}"><div class="spread"><h1>${esc(q.title)}</h1><span class="pill">${progress(s)} из ${s.cards.length}</span></div>
    <div class="panel story tone${r.q%6}"><p>${esc(q.prompt)}</p>${content}</div>
    ${s.phase==='vote'?vote(s):reveal(s)}</div>`
}
const titles={
  detective:'Шерлок вечера', mystery:'Тёмная лошадка', book:'Открытая книга',
  oracle:'Я так и знал', duo:'Телепатическая связь', suspect:'Подозреваемый № 1'
}

function awardCard(s,award) {
  const {kind,value,ids,pairs}=award
  const percent=(100*value).toLocaleString('ru-RU',{maximumFractionDigits:1})+'%'
  const details={
    detective:value+' '+plural(value,'верная догадка','верные догадки','верных догадок')+' об авторе',
    mystery:value?'Друзья узнали автора лишь в '+percent+' случаев':'Никто не угадал автора',
    book:value===1?'Все голоса попали в цель':'Друзья угадали автора в '+percent+' случаев',
    oracle:value+' '+plural(value,'точный прогноз','точных прогноза','точных прогнозов')+' автора',
    duo:'Лучше всех узнавали друг друга. На двоих '+value+' '+plural(value,'попадание','попадания','попаданий'),
    suspect:'«Это точно ты!» Друзья ошибочно выбрали это имя '+value+' '+plural(value,'раз','раза','раз')
  }
  const everyone=pairs?.length===s.players.length*(s.players.length-1)/2
  const winners=pairs
    ? everyone?'Все пары':pairs.map(pair=>pair.map(id=>name(s,id)).join(' и ')).join(' · ')
    : ids.map(id=>name(s,id)).join(', ')
  const tone=Object.keys(titles).indexOf(kind)
  return `<article class="award panel tone${tone}">
    ${medal(kind)}
    <h2>${titles[kind]}</h2>
    <p class="laureates">${winners}</p>
    <p class="award-reason">${details[kind]}</p>
  </article>`
}

function ceremonyButtons(s) {
  const {step,total}=s.finish.ceremony
  if(!host(s)) return step?'':'<p class="muted">Дальше — номинации вечера</p>'
  const next=step===0?'Вручить номинации':step===total?'Все итоги':'Следующая номинация'
  return `<div class="award-actions line">
    ${btn('award',next,'yellow',step?'arrow':'trophy',`data-value="${step}"`)}
    ${step<total?btn('allAwards',step?'Открыть все':'Показать все сразу','link', '',`data-value="${step}"`):''}
  </div>`
}

export function final(s,screen) {
  const c=s.finish.ceremony
  const showing=c && c.step<=c.total
  if(showing && c.step) {
    return `<div class="page presentation center stack" aria-live="polite">
      <h1 class="tagline">${icon('trophy')} Номинация ${c.step} из ${c.total}</h1>
      ${awardCard(s,c.awards[c.step-1])}
      ${ceremonyButtons(s)}
    </div>`
  }
  const max=Math.max(...s.players.map(p=>p.score))
  const winners=s.players.filter(p=>p.score===max)
  const ranked=s.players.some(p=>p.score!==0 || p.betsUsed)
  const recap=c && !showing?`<section class="award-recap">
      <div class="spread"><h2>Номинации вечера</h2><a class="link" href="#scores">К счёту ${icon('arrow')}</a></div>
      <div class="award-grid">${c.awards.map(a=>awardCard(s,a)).join('')}</div>
    </section>`:''
  return `<div class="page">
    ${recap}
    <div id="scores" class="playarea results"><section class="center stack">
      <img src="/friends.svg" width="290" height="260" alt="">
      <p class="tagline">${icon('trophy')} ${ranked?(winners.length>1?'Общая победа!':'Победитель игры'):'Все остались загадкой!'}</p>
      <h1>${ranked?winners.map(p=>esc(p.name)).join(', '):'Вот это компания!'}</h1>
      <p>${ranked?points(max)+' · ':''}Сыграно ${progress(s)} из ${s.cards.length}</p>
      ${showing?ceremonyButtons(s):''}
      <p class="muted">${s.finish.extra?'У игроков было разное число попыток угадать автора.':'У всех поровну попыток угадать автора — по '+s.finish.attempts[0]+'.'}</p>
      ${s.wifi?'<p class="muted">Через пять минут после финала доступ по Wi-Fi закроется автоматически.</p>':''}
      ${screen?'':'<a class="btn red" href="/">На главную</a>'}
    </section>${scores(s)}</div></div>`
}
