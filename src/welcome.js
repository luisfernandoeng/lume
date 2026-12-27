import { createElement, ArrowLeft, ArrowRight, BookOpen, Check, ChevronDown, FileDown,
  FileText, FolderOpen, PanelLeft, Save, Scan, Search, Share, X } from 'lucide'
import './welcome.css'

const steps = [
  {
    title: 'Sua primeira nota',
    copy: 'Comece a escrever. O Lume guarda o rascunho neste computador. Use <kbd>Ctrl+S</kbd> para escolher um arquivo. Depois, as edições são salvas automaticamente.',
    action: 'open', label: 'Abrir arquivo', icon: FileText,
    scene: `
      <div class="wl-window">
        <div class="wl-bar"><i data-glyph="panel"></i>Rascunho <i data-glyph="down"></i>
          <span>Aa</span><i data-glyph="search"></i><i class="wl-highlight" data-glyph="save"></i>
        </div>
        <div class="wl-page">
          <strong>Roteiro de viagem</strong>
          Ver o nascer do sol em São Luís.<i class="wl-caret"></i>
        </div>
      </div>`
  },
  {
    title: 'Conecte suas notas',
    copy: 'Abra uma pasta em <b>Arquivos</b>. Digite <code>[[São Luís]]</code> para criar um link entre notas. Use <code>#viagem</code> para agrupar assuntos em <b>Conexões</b>.',
    action: 'folder', label: 'Abrir pasta', icon: FolderOpen,
    scene: `
      <div class="wl-window wl-split">
        <div class="wl-files">
          <b><i data-glyph="folder"></i>Arquivos</b>
          <span><i data-glyph="file"></i>Roteiro.md</span>
          <span><i data-glyph="file"></i>São Luís.md</span>
        </div>
        <div class="wl-page">
          <strong>Roteiro de viagem</strong>
          Destino <u>São Luís</u>
          <span class="wl-tag">#viagem</span>
        </div>
      </div>`
  },
  {
    title: 'Do rascunho ao PDF',
    copy: 'Pressione <kbd>F8</kbd> para escrever em modo Foco e <kbd>Esc</kbd> para sair. Em <b>Exportar</b>, escolha <b>PDF</b> e veja seu texto em seis modelos antes de salvar.',
    action: 'guide', label: 'Ler Primeiras notas', icon: BookOpen,
    scene: `
      <div class="wl-window">
        <div class="wl-bar"><i data-glyph="panel"></i>Roteiro.md <i data-glyph="down"></i>
          <span class="wl-highlight"><i data-glyph="share"></i>Exportar</span>
        </div>
        <div class="wl-page">
          <strong>Roteiro de viagem</strong>
          <div class="wl-lines"><i></i><i></i></div>
        </div>
        <div class="wl-focus"><i data-glyph="focus"></i>Foco</div>
        <div class="wl-export"><i data-glyph="pdf"></i>Exportar PDF…</div>
      </div>`
  }
]

const glyphs = { panel:PanelLeft, down:ChevronDown, search:Search, save:Save,
  folder:FolderOpen, file:FileText, focus:Scan, share:Share, pdf:FileDown }
const icon = (glyph, size = 16) => createElement(glyph, {
  'aria-hidden': 'true', width: size, height: size, 'stroke-width': 1.8
})

export async function welcome() {
  if (document.querySelector('#welcomeDialog')) return null
  const dialog = document.createElement('dialog')
  dialog.id = 'welcomeDialog'
  dialog.setAttribute('aria-labelledby', 'welcomeTitle')
  dialog.setAttribute('aria-describedby', 'welcomeCopy')
  dialog.innerHTML = `
    <div class="wl-head">
      <div class="wl-logo"><img src="lume.svg" alt="">Lume</div>
      <div class="wl-progress" role="group" aria-label="Etapas do guia"></div>
      <button data-welcome="skip" title="Pular guia (Esc)">Pular guia</button>
    </div>
    <div class="wl-scene" aria-hidden="true"></div>
    <div class="wl-body">
      <div aria-live="polite" aria-atomic="true">
        <span class="wl-count"></span>
        <h2 id="welcomeTitle"></h2>
        <p id="welcomeCopy"></p>
      </div>
      <button class="wl-link"></button>
    </div>
    <div class="wl-foot">
      <button data-welcome="back" title="Voltar (←)">Voltar</button>
      <button data-welcome="write" class="wl-start">Escrever agora</button>
      <button data-welcome="next" class="primary" autofocus>Avançar</button>
    </div>`
  const find = selector => dialog.querySelector(selector)
  const back = find('[data-welcome=back]'), next = find('[data-welcome=next]')
  const start = find('[data-welcome=write]')
  find('[data-welcome=skip]').append(icon(X, 14))
  back.prepend(icon(ArrowLeft))
  next.append(icon(ArrowRight))
  const dots = steps.map((step, i) => {
    const button = document.createElement('button')
    button.title = step.title
    button.setAttribute('aria-label', (i + 1) + ' de ' + steps.length + '. ' + step.title)
    button.onclick = () => show(i)
    find('.wl-progress').append(button)
    return button
  })

  let current = 0
  function show(index) {
    current = Math.min(steps.length - 1, Math.max(0, index))
    const step = steps[current], last = current === steps.length - 1
    back.hidden = current === 0
    start.classList.toggle('primary', last)
    next.hidden = last
    dots.forEach((dot, i) => {
      if (current === i) dot.setAttribute('aria-current', 'step')
      else dot.removeAttribute('aria-current')
    })
    find('.wl-scene').innerHTML = step.scene
    for (const el of dialog.querySelectorAll('[data-glyph]')) el.append(icon(glyphs[el.dataset.glyph], 14))
    find('.wl-count').textContent = 'Etapa ' + (current + 1) + ' de ' + steps.length
    find('#welcomeTitle').textContent = step.title
    find('#welcomeCopy').innerHTML = step.copy
    const link = find('.wl-link')
    link.dataset.welcome = step.action
    link.replaceChildren(icon(step.icon), step.label)
    if (dialog.open) (last ? start : next).focus({preventScroll:true})
    dialog.scrollTop = 0
  }
  dialog.addEventListener('click', e => {
    const action = e.target.closest('[data-welcome]')?.dataset.welcome
    if (action === 'next' || action === 'back') show(current + (action === 'next' ? 1 : -1))
    else if (action) dialog.close(action === 'skip' ? '' : action)
  })
  dialog.addEventListener('keydown', e => {
    if (e.altKey || e.metaKey || e.ctrlKey || e.isComposing) return
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      show(current + (e.key === 'ArrowRight' ? 1 : -1))
    }
  })
  show(0)
  document.body.append(dialog)
  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      dialog.remove()
      resolve(dialog.returnValue || null)
    }, { once:true })
    dialog.showModal()
  })
}
