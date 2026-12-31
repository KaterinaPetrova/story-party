import { icon, esc, btn, avatar, plural } from './ui.js'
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
    const extras=[forecasts?'По прежним правилам +'+forecasts+' за прогнозы':'',bonus||finished&&s.surprises?'Бонусы +'+bonus:''].filter(Boolean)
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
  return `<div class="page field ${s.questions.length>7?'many ten':s.questions.length>4?'many':''}"><div class="spread"><h1>${topics?'Последние карточки':'Игровое поле'}</h1><span class="pill">${topics?'До финала '+extra:'Открыто '+progress(s)+' из '+s.cards.length}</span></div>
  <div class="playarea"><div class="stack">
  ${topics?'<div class="hint">Остались темы, которые помогут дать каждому поровну попыток угадать автора. После последней карточки игра подведёт итоги.</div>':host(s)&&s.demo&&!progress(s)?'<div class="hint demo-hint"><b>Вот ты кто! · Демо</b> Откройте любую карточку и угадайте, кто из четверых это написал. В настоящей игре на карточках будут ответы ваших друзей.</div>':''}
  <div class="turn">${avatar(s,player(s,s.turnId))}<b>${mine?'Ваш ход':('Ходит '+name(s,s.turnId))}</b>${canPick?`<span>${mine?'Выберите карточку':s.demo?'Откройте карточку за игрока':'Игрок выбирает на телефоне. Вы можете открыть карточку по его просьбе.'}</span>`:''}</div>
  <div class="board">${rows}</div>
  ${host(s)&&progress(s)?`<div class="line">${btn('finish','Подвести итоги','link','trophy')}${!extra?'<span class="muted">У всех поровну попыток угадать автора</span>':''}</div>`:''}
  </div>${scores(s)}</div></div>`
}
function betDots(left) {
  return `<span class="bet-dots" role="img" aria-label="Доступно ставок — ${left} из 3" id="bet-count">
    ${[1,2,3].map(n=>`<i class="${n<=left?'left':'spent'}"></i>`).join('')}
  </span>`
}
function betSwitch(left) {
  if(left===undefined) return ''
  if(!left) return `<span class="line bet-empty muted">×2 ${betDots(0)}</span>`
  return `<label class="line bet-switch">
    <span class="bet-info">
      <span class="bet-title">Я тебя знаю! ×2</span>
      <span id="bet-odds">Угадаете <b>+2</b> · Ошибётесь <b>−1</b></span>
    </span>
    <span class="bet-control">
      <input id="bet" type="checkbox" role="switch" aria-label="Я тебя знаю!" aria-describedby="bet-count bet-odds">
      ${betDots(left)}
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
    <span class="muted">Прогноз для забавы. На счёт он не влияет.</span>
  </div>`
}

function vote(s) {
  const {me,players,round}=s
  const photo=s.questions[round.q].type==='image'
  const waiting=players.length-round.voted
  let choices=''
  if(s.role!=='player' && s.demo) choices=`<h3>Кто это написал?</h3>
      <span class="muted vote-notice">Угадайте сами. В настоящей игре каждый выбирает имя на своём телефоне.</span>
      <div class="choices">${players.map(p=>btn('demoVote',avatar(s,p)+'<span class="name">'+esc(p.name)+'</span>','','',`data-value="${p.id}"`)).join('')}</div>`
  else if(s.role!=='player') choices=`<h2>${photo?'Чьё фото?':'Кто это написал?'}</h2>${waiting?'<p>Голосуйте на своих телефонах.</p>':''}`
  else {
    if(me.vote!==undefined) choices=`<div class="voted">${icon('check')} ${me.isAuthor?'Ваш прогноз — '+forecast(s,me.vote,me.id):'Ваш выбор — '+name(s,me.vote)}</div>
      ${me.bet?`<p class="line bet-accepted" role="status">Ставка ×2 принята ${betDots(me.betsLeft)}</p>`:''}`
    else if(me.isAuthor) choices=`<span class="pill">${photo?'Это ваше фото!':'Это ваш ответ!'}</span>${predictionControls(s)}`
    else choices=`<h3>${photo?'Кто прислал фото?':'Кто это написал?'}</h3>
      <span class="muted vote-notice">После раскрытия все увидят ваш выбор и ставку.</span>
      ${betSwitch(me.betsLeft)}
      ${namesForVote(s)}`
  }
  return `<section class="center stack ballot">${choices}
    <div class="counter" role="status">${icon('people')}${s.demo?'Игроки уже проголосовали':waiting?'Голоса':'Все проголосовали'} · ${round.voted} из ${players.length}</div>
    ${host(s)?waiting?btn('force','Не ждать остальных','link muted'):s.demo?btn('reveal','Раскрыть без догадки','link muted'):btn('reveal','Раскрыть автора','red','star'):!waiting && !round.voteEndsAt?'<p class="muted">Ведущий сейчас откроет имя</p>':''}
  </section>`
}
function suspense(s) {
  const {count,total,playerId}=s.round.mistake
  const guess=player(s,playerId).name
  return `<div class="page suspense"><section class="panel center stack tone1" role="status">
    <span class="pill">Коллективное заблуждение</span>
    <p>${count} из ${total} думают, что это…</p>
    <div class="glances${guess.length>7?' long-name':''}"><h1>${esc(guess)}</h1></div>
    <span class="thinking" aria-hidden="true"><i></i><i></i><i></i></span>
  </section></div>`
}
function resultMark(amount,answered) {
  const ok=amount>0
  const label=!answered?'Без очков':ok?'Верно':'Мимо'
  const value=ok?'+'+amount:signedScore(amount)
  return `<span class="result-mark ${!answered?'skipped':ok?'right':'miss'}" aria-label="${label}, ${value}">
    ${answered?icon(ok?'check':'close'):''}<b>${value}</b></span>`
}

function forecastReason(s) {
  const r=s.round
  if(r.prediction===undefined) return 'Автор пропустил прогноз.'
  if(typeof r.prediction==='number') return `Угадали автора — ${r.correct.length}. За прогноз числом очки не начислялись.`
  const counts=new Map()
  let total=0
  for(const {choice} of r.ballots) {
    if(!choice) continue
    total++
    counts.set(choice,(counts.get(choice)||0)+1)
  }
  if(!total) return 'Никто не проголосовал.'
  const max=Math.max(...counts.values())
  const leaders=s.players.filter(p=>counts.get(p.id)===max).map(p=>p.name)
  if(leaders.length>1) {
    const names=leaders.slice(0,-1).join(', ')+' и '+leaders.at(-1)
    return `${esc(names)} делят первое место — по ${max} ${plural(max,'голосу','голоса','голосов')}.`
  }
  return `<strong>${r.predictionAwarded?'Прогноз сбылся':'Прогноз не сбылся'}.</strong> Больше всего голосов — ${esc(leaders[0])} (${max} из ${total}).`
}

function voteTable(s) {
  const r=s.round
  if(!r.ballots) return ''
  const author=player(s,r.authorId)
  const who=p=>`<span class="result-person">${avatar(s,p)}<span>${esc(p.name)}${p.id===s.me?.id?' <small>(вы)</small>':''}</span></span>`
  const rows=r.ballots.map(b=>{
    const voter=player(s,b.playerId)
    return `<tr${s.me?.id===voter.id?' class="mine"':''}>
      <th scope="row">${who(voter)}</th>
      <td>${b.choice?name(s,b.choice):'<span class="muted">Пропуск</span>'}</td>
      <td>${b.bet?'<span class="stake-badge" title="Я тебя знаю!">×2</span>':'<span class="no-stake">—</span>'}</td>
      <td>${resultMark(b.points,b.choice!==null)}</td>
    </tr>`
  }).join('')
  const numeric=typeof r.prediction==='number'
  const target=r.prediction===undefined?'Пропуск':numeric?String(r.prediction):
    r.prediction===author.id?'«Меня угадают»':'Выберут: '+name(s,r.prediction)
  return `<section class="panel vote-table" aria-labelledby="breakdown-title">
    <h2 id="breakdown-title">Кто за кого</h2>
    <table aria-labelledby="breakdown-title">
      <thead><tr><th scope="col">Игрок</th><th scope="col">За кого</th><th scope="col">Ставка</th><th scope="col">Очки</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot>
        <tr class="prediction-row">
          <th scope="row"><small>Автор</small>${who(author)}</th>
          <td colspan="2"><small>Прогноз автора</small><b>${target}</b></td>
          <td class="no-stake" aria-label="Прогноз без очков">—</td>
        </tr>
        <tr><td class="prediction-note" colspan="4">${forecastReason(s)}</td></tr>
      </tfoot>
    </table>
  </section>`
}

function bonusNotice(s) {
  const recipient=s.me?.id===s.turnId?'Отвечаете вы':'Отвечает '+name(s,s.turnId)
  const splash=s.demo?'':`<div class="bonus-splash" aria-hidden="true">
    <svg viewBox="0 0 96 94" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round">
      <path d="M12 32l-7-5m14-4-2-9m61 12 3-9m4 18 7-5"/>
      <rect x="17" y="52" width="62" height="37" rx="5" fill="#fa503f"/>
      <path fill="#fffefa" d="M41 52h14v37H41z"/>
      <path class="prize-star" fill="#fffefa" d="M48 13q3 15 16 17-13 2-16 17-3-15-16-17 13-2 16-17Z"/>
      <g class="prize-lid" fill="#ccb3ff">
        <path d="M48 41Q19 40 27 28q9-10 21 13 12-23 21-13 8 12-21 13Z"/>
        <rect x="12" y="41" width="72" height="15" rx="4"/>
        <path fill="#fffefa" d="M40 41h16v15H40z"/>
      </g>
    </svg>
    <div><strong>Бонусный вопрос!</strong><span>${recipient}</span></div>
  </div>`
  return `${splash}<div class="bonus">
    <div role="status"><h3>${icon('gift')} Бонусный вопрос</h3><p>${recipient}</p></div>
    ${host(s)?btn('bonus','Открыть вопрос','yellow'):'<span class="muted">Ведущий откроет его после рассказа.</span>'}
  </div>`
}

function reveal(s,story) {
  const r=s.round
  const p=player(s,r.authorId)
  const twist=r.mistake
  return `<div class="reveal-layout">
    <section class="reveal-story center stack">
      ${story}
      ${twist?`<p class="twist">${twist.count} из ${twist.total} выбрали имя «${name(s,twist.playerId)}»</p>`:''}
      <div class="author">${twist?'<span>А это вообще-то…</span>':'<span>Автор</span>'}${avatar(s,p)}${esc(p.name)}</div>
      <p class="storycall${s.demo?' demo-explainer':''}">${s.demo?'В настоящей игре автор сейчас рассказал бы подробности.':'Слово автору!'}</p>
    </section>
    ${voteTable(s)}
    <div class="reveal-actions center stack">
      ${r.surprise?bonusNotice(s):''}
      ${host(s)?r.surprise?btn('next','Пропустить вопрос','link muted'):nextButton(s):''}
    </div>
  </div>`
}
const nextButton = s=>btn('next',progress(s)===s.cards.length||s.finish.last?'К итогам':'Вернуться на поле','yellow','arrow')
function quiz(s) {
  const q=s.round.quiz
  const answered=Object.hasOwn(q,'guess')
  const mine=s.me?.id===s.turnId
  const canAnswer=mine&&!answered
  const result=q.guess===null?'Разгадка':q.guess===q.correct?'Верно!':'В этот раз мимо'
  const credit=s.round.bonusAwarded?(mine?'Вам +1 очко':name(s,s.turnId)+' получает +1 очко'):'0 очков'
  return `<div class="page stage quiz">
    <div class="spread"><h1>${icon('gift')} Бонусный вопрос</h1><span class="pill">${answered?(s.round.bonusAwarded?'+1 очко':'0 очков'):'За верный ответ +1'}</span></div>
    <section class="panel stack">
      <p class="tagline">${mine?'Ваш вопрос':'Отвечает '+name(s,s.turnId)}</p>
      <h2>${esc(q.question)}</h2>
      <div class="options">${q.options.map((option,i)=>{
        const right=answered&&q.correct===i, guessed=answered&&q.guess===i
        const style=right?'right':guessed?'miss':''
        const verdict=[guessed?(mine?'Ваш выбор':'Выбор игрока'):'',right?'Верный ответ':''].filter(Boolean).join(' · ')
        const label=`<span class="index tone${i}">${'АБВ'[i]}</span>
          <span class="name">${esc(option)}${verdict?`<small>${verdict}</small>`:''}</span>
          ${right?icon('check'):guessed?icon('close'):''}`
        return canAnswer?`<button class="btn option" data-do="guess" data-value="${i}">${label}</button>`:
          `<div class="answer-option option ${style}">${label}</div>`
      }).join('')}</div>
      ${answered?`<div class="explanation" role="status"><h3>${result}${s.round.bonusAwarded?' '+credit:''}</h3><p>${esc(q.detail)}</p>
        <a class="link muted" target="_blank" rel="noopener noreferrer" href="${esc(q.source)}">${esc(q.outlet)} ↗</a></div>`:
        `<p class="muted">${s.demo?'Игрок выбирает ответ автоматически…':!mine?'Ждём ответа с телефона игрока.':'Выберите один вариант.'}</p>`}
    </section>
    ${host(s)?`<div class="line quiz-actions">${answered?nextButton(s):s.demo?btn('demoGuess','Показать ответ игрока','yellow'):btn('showAnswer','Открыть ответ без очков','link muted')+btn('next','Пропустить','link muted')}</div>`:''}
  </div>`
}
function personalResult(s) {
  if(s.phase!=='reveal' || s.role!=='player' || !s.me) return ''
  const {round:r,me}=s
  const pickedBy=(r.ballots||[]).filter(b=>b.choice===me.id).map(b=>name(s,b.playerId)).join(', ')
  const banner=(tone,symbol,title,detail,amount='')=>`<div class="my-result ${tone}" role="status">
    ${icon(symbol)}<div><strong>${title}</strong><p>${detail}</p></div>${amount?`<b>${amount}</b>`:''}
    ${pickedBy?`<p class="picked-by">Вас выбрали — ${pickedBy}</p>`:''}</div>`
  if(me.isAuthor) {
    const known=typeof r.prediction==='string' && !r.predictionTie && r.voted>1
    const title=known?(r.predictionAwarded?'Прогноз сбылся!':'Прогноз не сбылся'):'Вы автор!'
    return banner('author-result','chat',title,'Прогноз на счёт не влияет')
  }
  const vote=r.ballots?.find(b=>b.playerId===me.id)
  if(!vote) return ''
  const author='Автор — '+name(s,r.authorId)
  if(vote.choice===null) return banner('pass','time','Вы пропустили ход',author,'0')
  const hit=vote.points>0
  const detail=(hit?author:'Ваш выбор — '+name(s,vote.choice)+'. '+author)+(vote.bet?' · Ставка ×2':'')
  return banner(hit?'hit':'miss',hit?'check':'close',hit?'Вы угадали!':'В этот раз мимо',detail,
    hit?'+'+vote.points:signedScore(vote.points))
}

function demoResult(s,guess) {
  if(s.phase!=='reveal' || !s.demo || !guess) return ''
  const hit=guess===s.round.authorId
  return `<div class="my-result ${hit?'hit':'miss'}" role="status">
    ${icon(hit?'check':'close')}<div><strong>${hit?'Вы угадали!':'В этот раз мимо'}</strong>
    <p>${hit?'':'Ваш выбор — '+name(s,guess)+'. '}Автор — ${name(s,s.round.authorId)}</p></div></div>`
}

// `guess` is the visitor's own pick in the demo. It lives only in the browser.
export function stage(s,guess) {
  if(s.phase==='suspense') return suspense(s)
  if(s.phase==='bonus') return quiz(s)
  const r=s.round, q=s.questions[r.q]
  const photo=q.type==='image'
  const content=photo?`<button class="round-photo" type="button" data-do="enlargePhoto" aria-label="Увеличить фотографию">
      <img src="/api/photo/${encodeURIComponent(s.code)}/${encodeURIComponent(r.cardId)}" alt="Фотография участника">
      <span>${icon('zoom')}</span></button>
      <button class="link photo-retry" type="button" data-do="retryPhoto" hidden>Загрузить снимок ещё раз</button>`:
    `<h2 class="${r.answer.length>85?'long':''}">«${esc(r.answer)}»</h2>`
  const story=`<div class="panel story tone${r.q%6}"><p>${esc(q.prompt)}</p>${content}</div>`
  const clock=s.phase==='vote' && Number.isFinite(r.voteEndsAt)
    ? `<span class="pill vote-clock" role="timer" aria-label="Осталось на голосование">${icon('time')}<b></b></span>` : ''
  return `<div class="page stage${s.phase==='reveal'?' reveal-stage':''}${photo?' photo-stage':''}">${personalResult(s)}${demoResult(s,guess)}
    <div class="spread${clock?' vote-heading':''}"><h1>${esc(q.title)}</h1><div class="round-meta"><span class="pill">${progress(s)} из ${s.cards.length}</span>${clock}</div></div>
    ${s.phase==='vote'?story+vote(s):reveal(s,story)}</div>`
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
      <img src="/evening.svg" width="350" height="245" alt="Коты всё ещё за столом. Один уснул на плече у друга, двое продолжают разговор.">
      <p class="tagline">${icon('trophy')} ${ranked?(winners.length>1?'Общая победа!':'Победитель игры'):'Все остались загадкой!'}</p>
      <h1>${ranked?winners.map(p=>esc(p.name)).join(', '):'Вот это компания!'}</h1>
      <p>${ranked?points(max)+' · ':''}Сыграно ${progress(s)} из ${s.cards.length}</p>
      ${showing?ceremonyButtons(s):''}
      <p class="muted">${s.finish.extra?'Игру остановили раньше, поэтому попыток угадать автора у игроков не поровну.':'У всех поровну попыток угадать автора — по '+s.finish.attempts[0]+'.'}</p>
      ${s.wifi?'<p class="muted">Через пять минут после финала доступ по Wi-Fi закроется автоматически.</p>':''}
      ${screen||showing?'':'<a class="btn red" href="/">На главную</a>'}
    </section>${scores(s)}</div></div>`
}
