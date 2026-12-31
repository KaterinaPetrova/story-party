import { avatar, btn, esc, icon, nameField, plural, submit, yearQuestion } from './ui.js'
import { qr } from './qr.js'
import { photoField } from './photos.js'

function questionCount(n) {
  return n+' '+plural(n,'вопрос','вопроса','вопросов')
}
function qrImage(url) {
  try {return `<div class="qr">${qr(url)}</div>`} catch {return ''}
}
export function invite(s) {
  const local=!s.wifi && ['localhost','127.0.0.1'].includes(new URL(s.joinUrl).hostname)
  const host=s.role==='host'
  const field=`<input id="invite-url" aria-label="Ссылка на анкету" readonly value="${esc(s.joinUrl)}">`
  if(host && local) return `<div class="stack center connect">
    <h2>Анкета для друзей</h2>
    <p>Пока анкета доступна только на этом компьютере. Подключите телефоны к той же сети, чтобы показать друзьям QR-код.</p>
    ${s.wifi===false?btn('wifiOn','Открыть доступ по Wi-Fi','red','devices'):'<p>Для игры дома запустите start-wifi.command.</p>'}
    <p class="muted">Используйте доверенную сеть. Чтобы собрать ответы из разных мест, создайте игру на сайте с постоянным адресом.</p>
    <p class="muted">Код игры <strong>${s.code}</strong></p>
    <a class="link" href="/room/${s.code}" target="_blank" rel="noopener">Открыть анкету на этом компьютере ↗</a>
  </div>`
  const restricted=s.wifi || /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(new URL(s.joinUrl).hostname)
  return `<h2 class="invite-heading">${host?'Анкета для друзей':'Войти в игру'}</h2>
    <div class="invitedata">${local?'':qrImage(s.joinUrl)}
      <div><h3>Код игры</h3><div class="code">${s.code}</div>
      <p class="muted">${local?'Откройте игру на этом компьютере.':'Наведите камеру телефона на QR-код.'}</p></div>
    </div>
    ${host?`<div class="invite-control">${field}${btn('copy','Скопировать ссылку','red','copy')}</div>
      <p class="muted">${restricted?'Ссылка работает в вашей сети Wi-Fi, пока запущен сервер на компьютере.':'Отправьте ссылку друзьям заранее. В день игры они откроют её снова.'}</p>`:''}`
}

export function questionHelp(q,collapsible=false) {
  const topic=yearQuestion(q)
  if(!topic) return ''
  const text=`<div class="question-tip"><p>${esc(topic.hint)}</p><p class="sample-line">${esc(topic.example)}</p></div>`
  const label=q.type==='image'?'Как выбрать снимок':'Подсказка и пример'
  return collapsible?`<details class="question-help"><summary>${label}</summary>${text}</details>`:text
}

export function preview(s) {
  return `<ol class="instructions">${s.questions.map(q=>
    `<li><strong>${esc(q.title)}${q.type==='image'?' · Ответ фотографией':''}</strong>${esc(q.prompt)}${questionHelp(q,true)}</li>`).join('')}</ol>
    <p class="muted">Вопросы выбраны при создании комнаты. Для другого набора создайте новую игру.</p>
    ${btn('close','Закрыть','yellow')}`
}

export function roster(s) {
  const people=s.players
  const ready=people.filter(p=>p.ready).length
  const start=people.length>=3&&ready===people.length
  const host=s.role==='host'
  return `<div class="spread"><h3>Участники</h3><span class="muted" role="status">${ready} ${plural(ready,'анкета','анкеты','анкет')}</span></div>
  ${!people.length?'<div class="empty-team"><img src="/seat.svg" width="195" height="150" alt=""><p>Здесь появятся имена тех, кто отправил анкету.</p></div>':
    `<div class="list">${people.map(p=>`<div class="person">${avatar(s,p)}<b class="name">${esc(p.name)}</b>
      <div class="status ${p.ready?'yes':''}">${p.ready?icon('check')+'Готово':'Пишет…'}</div>
      ${host?btn('remove','','link muted','close',`data-id="${p.id}" aria-label="Убрать игрока ${esc(p.name)}"`):''}
    </div>`).join('')}</div>`}
  ${host?btn('start','Начать игру','yellow wide','play',start?'':'disabled')+
    `<p class="muted">${start?'Начинайте, когда все соберутся. С началом игры приём анкет закроется.':people.length<3?'Для старта нужны хотя бы три игрока. Хотите тоже сыграть? Заполните анкету с телефона.':'Ждём, пока все отправят анкеты.'}</p>`:''}`
}

export function lobby(s) {
  return `<div class="page lobby public">
    <div class="spread prep-heading"><h1>${s.role==='host'?'Сбор ответов':'Подключайтесь с телефонов'}</h1>
      ${s.role==='host'?btn('preview',questionCount(s.questions.length)+' в анкете','link','help'):''}
    </div>
    ${s.role==='host'?'<p class="prep-note">Анкеты можно собрать заранее. В день встречи откройте свою игру с главной страницы в этом браузере.</p>':''}
    <div class="twocol"><section id="invitation" class="panel"></section>
      <section id="roster" class="panel stack"></section>
    </div></div>`
}

export function questionnaire(s,draft) {
  const n=s.questions.length
  const photos=s.questions.filter(q=>q.type==='image').length
  const intro=photos===n?'Выберите по одному снимку на каждый вопрос.':
    photos?'Отвечайте короткой фразой. В вопросах со значком фото загрузите по одному снимку.':
    'Напишите по одной короткой фразе. Оставьте друзьям зацепку. Если захотите, расскажете подробности за игрой.'
  return `<div class="page questionnaire">
    <div class="survey-intro stack">
      <div class="tagline">${icon('chat')} Анкета для игры «Вот ты кто!»</div>
      <h1>Ваши ответы</h1>
      <p>${intro} ${photos?'Если захотите, расскажете подробности за игрой.':''}</p>
      <div class="form-meter">
        <div class="spread"><strong id="filled" aria-live="polite"></strong><span>${questionCount(n)}</span></div>
        <div class="meter" aria-hidden="true">${s.questions.map((_,i)=>`<i class="tone${i%6}"></i>`).join('')}</div>
      </div>
      <img src="/listen.svg" alt="" width="240" height="192">
    </div>
    <form class="panel stack answer-form" id="answers">
      ${s.me?'':nameField}
      <p class="muted">Имя увидят участники игры. ${photos?'Выбирайте фото, которые готовы показать всей компании. Они сохранятся на сервере после отправки анкеты.':'В самих ответах не подписывайтесь.'}</p>
      <div id="name-error" role="alert"></div>
      ${s.questions.map((q,i)=>`<div class="answer stack">
        <label for="answer-${i}" class="labeltext"><span class="index tone${i%6}">${i+1}</span><span>${q.type==='image'?icon('image')+' ':''}${esc(q.prompt)}</span></label>
        ${questionHelp(q,true)}
        ${q.type==='image'?photoField(i,draft?.answers?.[i]):`<textarea id="answer-${i}" required name="answer" maxlength="160" placeholder="Пара слов или предложение" rows="2">${esc(draft?.answers?.[i])}</textarea>
        <span aria-hidden="true" class="remaining"></span>`}
      </div>`).join('')}
      ${s.storiesPerPlayer===n?'':`<p class="muted">Игра случайно выберет ${s.storiesPerPlayer} из ${n} ваших ответов.</p>`}
      <p class="hint">Проверьте имя и ответы. После отправки изменить их не получится.</p>
      <div id="answer-error" role="alert"></div>
      ${submit('Отправить ответы')}
      <p class="muted draft-note" role="status">Черновик сохраняется в этом браузере.</p>
    </form>
  </div>`
}

export function waiting(s) {
  const name=esc(s.players.find(p=>p.id===s.me.id).name)
  return `<section class="page panel center stack received">
    <img src="/listen.svg#sent" width="210" height="168" alt="">
    <div class="tagline">${icon('check')} Ответы приняты · Игра ${s.code}</div>
    <h1>Спасибо, ${name}!</h1>
    <p>Анкету можно закрыть. В день игры откройте ту же ссылку в этом браузере. Когда ведущий запустит игру, здесь появится поле.</p>
    ${btn('transfer','Играть с другого устройства','link','devices')}
  </section>`
}

export function ticketView(url) {
  return `<div class="stack center ticket">
    <p>Откройте личную ссылку на втором устройстве или отсканируйте QR-код его камерой.</p>
    ${qrImage(url)}
    <p class="hint">Ссылка действует один раз в течение 5 минут. Она даёт право играть от вашего имени. Сохраните её в тайне.</p>
    <input id="ticket-url" readonly aria-label="Личная ссылка на игру" value="${esc(url)}">
    ${btn('copyTicket','Скопировать личную ссылку','yellow wide','copy')}
  </div>`
}
