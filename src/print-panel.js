import { createElement, Check, FileDown, Maximize2, Minus, Plus, X } from 'lucide'
import { setting, remember } from './bridge.js'
import { models } from './print-core.js'
import {omitted} from './frontmatter.js'
import './print.css'

function icon(glyph, size = 16) {
  return createElement(glyph, { 'aria-hidden': 'true', width: size, height: size, 'stroke-width': 1.8 })
}

function controls(format, name) {
  const dialog = document.createElement('dialog')
  dialog.id = 'printDialog'
  dialog.setAttribute('aria-labelledby', 'printTitle')
  dialog.innerHTML = `
    <div class="ps-top">
      <div><h2 id="printTitle"></h2><div class="ps-filename"></div></div>
      <button class="ps-close" title="Fechar" aria-label="Fechar"></button>
    </div>
    <div class="ps-body">
      <div class="ps-options">
        <h3 id="printModel">Modelo</h3>
        <div class="ps-models" role="group" aria-labelledby="printModel"></div>
        <label class="ps-props" hidden><input type="checkbox"> Incluir propriedades YAML</label>
        <p class="ps-summary"></p>
      </div>
      <div class="ps-preview">
        <div class="ps-toolbar">
          <span>Prévia contínua</span>
          <button class="ps-minus" title="Diminuir prévia" aria-label="Diminuir prévia"></button>
          <output class="ps-scale"></output>
          <button class="ps-plus" title="Ampliar prévia" aria-label="Ampliar prévia"></button>
          <button class="ps-fit" title="Ajustar à largura" aria-label="Ajustar à largura"></button>
        </div>
        <div class="ps-viewport" tabindex="0" role="region" aria-label="Prévia do documento">
          <div class="ps-progress" role="status">Preparando a prévia…</div>
          <div class="ps-sheet" hidden></div>
        </div>
      </div>
    </div>
    <div class="ps-actions">
      <div class="ps-feedback" role="status"></div>
      <button class="ps-cancel outline">Cancelar</button>
      <button class="primary" id="printConfirm" disabled></button>
    </div>`
  const get = selector => dialog.querySelector(selector)
  get('#printTitle').textContent = 'Exportar como ' + format
  get('.ps-filename').textContent = name
  get('.ps-filename').title = name
  get('.ps-summary').textContent = format === 'PDF'
    ? 'Documento inteiro em A4. As quebras de página aparecem no PDF.'
    : 'Documento inteiro em uma página HTML com estilos e imagens locais incorporados.'
  get('#printConfirm').append(icon(FileDown, 17), 'Exportar ' + format)
  get('.ps-close').append(icon(X, 18))
  get('.ps-minus').append(icon(Minus))
  get('.ps-plus').append(icon(Plus))
  get('.ps-fit').append(icon(Maximize2, 15))
  return { dialog, get }
}

function zoomControls(get) {
  const area = get('.ps-viewport'), sheet = get('.ps-sheet')
  let scale = 1, fit = true
  function adjust(step = 0) {
    fit = !step
    const size = fit ? (area.clientWidth - 48) / (210 * 96 / 25.4) : scale + step
    const previous = scale
    scale = Math.min(1.8, Math.max(.2, size))
    sheet.style.zoom = scale
    get('.ps-scale').textContent = Math.round(scale * 100) + '%'
    get('.ps-minus').disabled = scale <= .201
    get('.ps-plus').disabled = scale >= 1.799
    get('.ps-fit').setAttribute('aria-pressed', String(fit))
    if (!sheet.hidden && previous) area.scrollTop *= scale / previous
  }
  get('.ps-minus').onclick = () => adjust(-.1)
  get('.ps-plus').onclick = () => adjust(.1)
  get('.ps-fit').onclick = () => adjust()
  const observer = new ResizeObserver(() => { if (fit) adjust() })
  observer.observe(area)
  adjust()
  return observer
}

export function choosePrint({ kind, name, text, resolveImage }, renderBook) {
  const { dialog, get } = controls(kind.toUpperCase(), name)
  const controller = new AbortController()
  const { signal } = controller
  const sheet = get('.ps-sheet')
  const confirm = get('#printConfirm')
  const meta=omitted(text)
  const include=get('.ps-props input')
  get('.ps-props').hidden=!meta
  let fields
  include.onchange=()=>{
    if(!fields || !result) return
    if(include.checked) result.book.querySelector('.paper-note').prepend(fields)
    else fields.remove()
    feedback()
  }
  function feedback() {
    const {missing}=result, notes=[]
    if(meta?.source.trim() && !include.checked) notes.push('As propriedades do início da nota não entram no documento. Marque a opção para incluí-las.')
    if(missing) notes.push(missing===1 ? 'Uma imagem indisponível será representada pela legenda.'
      : missing+' imagens indisponíveis serão representadas pelas legendas.')
    get('.ps-feedback').textContent=notes.join(' ')
  }
  const saved = setting('printPaper', 'classico')
  let model = models.some(([id]) => id === saved) ? saved : 'classico'
  let result = null

  function select(id) {
    model = id
    for (const b of get('.ps-models').children) {
      b.setAttribute('aria-pressed', String(b.dataset.model === id))
    }
    if (result) result.book.dataset.paper = id
    remember('printPaper', id)
  }
  for (const [id, label] of models) {
    const button = document.createElement('button')
    button.dataset.model = id
    button.innerHTML = '<span class="ps-thumb" aria-hidden="true"><b>Aa</b><i></i><i></i><i></i><em></em></span>'
    button.append(icon(Check, 13), label)
    button.setAttribute('aria-pressed', String(model === id))
    button.onclick = () => select(id)
    get('.ps-models').append(button)
  }
  get('.ps-close').onclick = get('.ps-cancel').onclick = () => dialog.close('cancel')
  get('.ps-viewport').onclick = e => {
    // Preview clicks never navigate the desktop WebView away from the editor.
    if (e.target.closest('a')) e.preventDefault()
  }
  confirm.onclick = () => dialog.close('export')
  document.body.append(dialog)
  dialog.showModal()
  get('[aria-pressed=true]').focus({ preventScroll: true })
  const observer = zoomControls(get)

  async function prepare() {
    try {
      if (signal.aborted) return
      result = await renderBook(meta?text.slice(meta.body):text, resolveImage, signal)
      if (signal.aborted) return
      if(meta) {
        fields=document.createElement('pre')
        fields.textContent=meta.source.trimEnd()
        include.onchange()
      }
      result.book.dataset.paper = model
      sheet.append(result.book)
      get('.ps-progress').hidden = true
      sheet.hidden = false
      feedback()
      await document.fonts.ready
      confirm.disabled = false
    } catch (error) {
      if (signal.aborted) return
      get('.ps-progress').textContent = 'Não foi possível montar o documento. ' + error.message
      get('.ps-progress').setAttribute('role', 'alert')
    }
  }
  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      controller.abort()
      observer.disconnect()
      dialog.remove()
      resolve(dialog.returnValue === 'export' && result ? { ...result, filename: name } : null)
    }, { once: true })
    setTimeout(prepare, 0)
  })
}
