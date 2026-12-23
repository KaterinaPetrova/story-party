// Only the canvas rendering goes into the answer. Never put a filename,
// a draft URL, or user-supplied bytes in the HTML template.
const inputLimit = 25 * 1024 * 1024
const answerLimit = 240 * 1024
const invalidFile = 'Не удалось открыть фото. Попробуйте выбрать снимок в JPG или PNG.'

export function photoField(index) {
  const id = 'answer-' + Number(index)
  return `<div class="photo-field" data-photo-index="${Number(index)}">
    <input type="hidden" name="answer">
    <input type="file" id="${id}" accept="image/*" hidden>
    <img class="photo-preview" alt="Фото для карточки" hidden>
    <div class="photo-actions">
      <button class="photo-pick smallbtn" aria-describedby="${id}-note ${id}-error" type="button">
        <svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="2" y="3" width="20" height="18" rx="3"/><circle cx="8" cy="9" r="2"/><path d="m3 18 5-5 3 3 5-6 6 7"/></svg>
        <span>Выбрать фото</span>
      </button>
      <button type="button" class="photo-remove link" hidden>Убрать</button>
    </div>
    <p class="photo-note" id="${id}-note">До 25 МБ. Снимок увидят все, когда откроют карточку.</p>
    <p class="photo-status" role="status"></p>
    <p class="photo-error" id="${id}-error" role="alert"></p>
  </div>`
}

// Canvas encoders can add an ICC profile or EXIF. Replace all application
// segments and comments in the encoded header with a fixed, empty JFIF header.
async function cleanJPEG(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error()
  const parts = [new Uint8Array([
    0xff,0xd8, 0xff,0xe0,0,16, 74,70,73,70,0, 1,1, 0, 0,1, 0,1, 0,0
  ])]
  for (let i=2; i+3<bytes.length;) {
    if (bytes[i] !== 0xff) throw new Error()
    const marker = bytes[i+1]
    if (marker === 0xda) {
      parts.push(bytes.subarray(i))
      return new Blob(parts,{type:'image/jpeg'})
    }
    const size = bytes[i+2] * 256 + bytes[i+3]
    if (size < 2 || i+2+size > bytes.length) throw new Error()
    if ((marker < 0xe0 || marker > 0xef) && marker !== 0xfe) {
      parts.push(bytes.subarray(i,i+2+size))
    }
    i += 2+size
  }
  throw new Error()
}

function asURL(blob) {
  return new Promise((resolve,reject)=>{
    const reader = new FileReader()
    reader.onload = ()=>resolve(reader.result)
    reader.onerror = ()=>reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

async function preparePhoto(file) {
  if (!file.size || file.type==='image/svg+xml' || /\.svgz?$/i.test(file.name)) throw new Error()
  const source = URL.createObjectURL(file)
  const image = new Image()
  const canvas = document.createElement('canvas')
  canvas.width = 0
  try {
    image.src = source
    await image.decode()
    const { naturalWidth:w, naturalHeight:h } = image
    if (!w || !h || w*h > 64000000) throw new Error()
    // Let the browser apply the original orientation before re-encoding.
    for (const [edge,quality] of [[1280,.86],[1280,.72],[1024,.69],[800,.64],[560,.6]]) {
      const ratio = Math.min(1,edge/Math.max(w,h))
      const width = Math.max(1,Math.round(w*ratio))
      const height = Math.max(1,Math.round(h*ratio))
      if (canvas.width!==width || canvas.height!==height) {
        canvas.width = width
        canvas.height = height
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = '#fff'
        ctx.fillRect(0,0,width,height)
        ctx.drawImage(image,0,0,width,height)
      }
      const blob = await new Promise(done=>canvas.toBlob(done,'image/jpeg',quality))
      if (!blob) throw new Error()
      if (blob.size > answerLimit) continue
      const jpeg = await cleanJPEG(blob)
      if (jpeg.size <= answerLimit) return asURL(jpeg)
    }
    throw new Error()
  } finally {
    URL.revokeObjectURL(source)
    canvas.width = canvas.height = 0
  }
}

export function setupPhotoFields(form, answers=[]) {
  for (const field of form.querySelectorAll('.photo-field')) {
    const file = field.querySelector('[type=file]')
    const answer = field.querySelector('[name=answer]')
    const preview = field.querySelector('img')
    const choose = field.querySelector('.photo-pick')
    const remove = field.querySelector('.photo-remove')
    const error = field.querySelector('.photo-error')
    const status = field.querySelector('.photo-status')
    function show(value, notify=true) {
      answer.value = value
      preview.hidden = remove.hidden = !value
      if (value) preview.src = value
      else preview.removeAttribute('src')
      choose.querySelector('span').textContent = value ? 'Заменить фото' : 'Выбрать фото'
      error.textContent = ''
      choose.removeAttribute('aria-invalid')
      if (notify) answer.dispatchEvent(new Event('input',{bubbles:true}))
    }
    preview.onerror = ()=>{
      show('')
      error.textContent = 'Не удалось прочитать фото. Выберите его ещё раз.'
    }
    const saved = answers?.[field.dataset.photoIndex]
    if (typeof saved==='string' && saved.startsWith('data:image/jpeg;base64,/9j/')) show(saved,false)
    choose.onclick = ()=>file.click()
    remove.onclick = ()=>{
      show('')
      choose.focus()
    }
    file.oninput = event=>event.stopPropagation()
    file.onchange = async()=>{
      const selected = file.files[0]
      file.value = ''
      if (!selected) return
      error.textContent = ''
      field.setAttribute('aria-busy','true')
      choose.disabled = remove.disabled = file.disabled = true
      status.textContent = 'Готовим фото…'
      try {
        if (selected.size > inputLimit) throw new Error()
        show(await preparePhoto(selected))
      } catch {
        const reason = selected.size > inputLimit ? 'Выберите фото размером до 25 МБ.' : invalidFile
        error.textContent = reason + (answer.value ? ' Пока выбрано прежнее фото.' : '')
      } finally {
        status.textContent = ''
        field.removeAttribute('aria-busy')
        choose.disabled = remove.disabled = file.disabled = false
      }
    }
  }
}

export function validatePhotoFields(form) {
  for (const field of form.querySelectorAll('.photo-field')) {
    const busy = field.hasAttribute('aria-busy')
    if (!busy && field.querySelector('[name=answer]').value) continue
    const button = field.querySelector('.photo-pick')
    if (busy) {
      field.querySelector('.photo-status').textContent = 'Готовим фото. Через пару секунд нажмите «Отправить ответы» ещё раз.'
    } else {
      field.querySelector('.photo-error').textContent ||= 'Выберите фото для этой карточки.'
      button.setAttribute('aria-invalid','true')
      button.focus({preventScroll:true})
    }
    field.scrollIntoView({block:'center'})
    return false
  }
  return true
}
