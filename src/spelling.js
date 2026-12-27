import { StateEffect } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import { isolateHistory } from '@codemirror/commands'
import { tokens } from './note-parser.js'
import './spelling.css'

const skip = new Set(['FrontMatter','CodeBlock', 'FencedCode', 'InlineCode', 'InlineMath', 'DisplayMath',
  'Link', 'Image', 'Autolink', 'URL', 'LinkReference', 'HTMLTag', 'HTMLBlock', 'TaskMarker'])
const ignored = new Set(['lume', 'markdown', 'ctrl', 'shift', 'alt', 'enter', 'backspace', 'esc',
  'latex', 'katex', 'tex', 'pdf', 'html', 'pt-br', 'aa', 'tag', 'tags'])
const updateMarks = StateEffect.define()
const typo = Decoration.mark({ class: 'lm-typo' })
let worker, nextId = 0, release, unavailable
const pending = new Map()
let closeMenu = null

function stop() {
  worker?.terminate()
  worker = null
  for (const resolve of pending.values()) resolve([])
  pending.clear()
}

function failed(message) {
  console.error('Falha no corretor ortográfico', message)
  unavailable = true
  stop()
  const status = document.createElement('div')
  status.className = 'lm-spell-menu'
  status.setAttribute('role', 'alert')
  status.style.cssText = 'bottom:40px;right:12px;padding:10px 16px'
  status.textContent = 'Não foi possível carregar o corretor ortográfico.'
  document.body.append(status)
  setTimeout(() => status.remove(), 5000)
}

function consult(request) {
  if (unavailable) return Promise.resolve([])
  if (!worker) {
    try { worker = new Worker('spell-worker.js') }
    catch (err) { failed(err); return Promise.resolve([]) }
    worker.onerror = e => failed(e.message)
    worker.onmessage = ({ data: { id, error, result } }) => {
      if (error) return failed(error)
      pending.get(id)?.(result)
      pending.delete(id)
    }
  }
  return new Promise(resolve => {
    const id = ++nextId
    pending.set(id, resolve)
    worker.postMessage({ id, ...request })
  })
}

// Only inspect visible prose, never the raw document as a whole. The syntax
// tree gives exact offsets for both collapsed and expanded Markdown.
async function inspect(view) {
  const { state } = view
  const tree = syntaxTree(state)
  const words = []
  for (const { from, to } of view.visibleRanges) {
    let start = from
    const skipTokens=tokens(state.sliceDoc(from,to),from,tree)
    let skipIndex=0
    function prose(end) {
      if (end <= start) return
      const source = state.sliceDoc(start, end)
      for (const m of source.matchAll(/[\p{L}\p{M}\d]+(?:[-'’][\p{L}\p{M}\d]+)*/gu)) {
        const word = m[0].normalize('NFC').replaceAll('’', "'")
        if (word.length < 2 || word.length > 48 || /\d|\p{Ll}\p{Lu}/u.test(word) ||
            /^[A-Z]{2,6}$/.test(word) || ignored.has(word.toLowerCase())) continue
        const offset = start + m.index
        while(skipTokens[skipIndex]?.to<=offset) skipIndex++
        if(skipTokens[skipIndex]?.from<offset+m[0].length) continue
        words.push({ word, from: offset, to: offset + m[0].length })
      }
    }
    tree.iterate({ from, to, enter(part) {
      if (skip.has(part.name)) {
        prose(Math.min(to, part.from))
        start = Math.max(start, part.to)
        return false
      }
    } })
    prose(to)
  }
  if (!words.length) return Decoration.none
  const errors = new Set(await consult({ words: [...new Set(words.map(w => w.word))] }))
  return Decoration.set(words.filter(w => errors.has(w.word) && !ignored.has(w.word.toLowerCase()))
    .map(w => typo.range(w.from, w.to)))
}

const plugin = ViewPlugin.fromClass(class {
  constructor(view) {
    this.view = view
    this.decorations = Decoration.none
    this.revision = 0
    clearTimeout(release)
    this.schedule()
  }
  schedule() {
    clearTimeout(this.timer)
    const revision = ++this.revision
    this.timer = setTimeout(async () => {
      const marks = await inspect(this.view)
      if (revision !== this.revision) return
      this.view.dispatch({ effects: updateMarks.of(marks) })
    }, 240)
  }
  update(update) {
    if (update.docChanged) {
      closeMenu?.()
      this.decorations = this.decorations.map(update.changes)
    }
    for (const tr of update.transactions) {
      for (const effect of tr.effects) if (effect.is(updateMarks)) this.decorations = effect.value
    }
    if (update.docChanged || update.viewportChanged ||
        syntaxTree(update.startState) !== syntaxTree(update.state)) this.schedule()
  }
  destroy() {
    this.revision++
    clearTimeout(this.timer)
    closeMenu?.()
    release = setTimeout(stop, 3000)
  }
}, { decorations: p => p.decorations })

export function spelling() {
  return [plugin, EditorView.contentAttributes.of({ spellcheck: 'false', lang: 'pt-BR' })]
}

export function spellMenu(view, event) {
  closeMenu?.()
  const target = event.target.closest('.lm-typo')
  if (!target || view.state.readOnly) return false
  const instance = view.plugin(plugin)
  if (!instance) return false
  const pos = view.posAtDOM(target)
  let from, to
  instance.decorations.between(pos, pos + 1, (a, b) => {
    if (a <= pos && pos < b) { from = a; to = b }
  })
  if (from == null) return false
  const word = view.state.sliceDoc(from, to).normalize('NFC').replaceAll('’', "'")
  if (!word || word.length > 48) return false
  event.preventDefault()
  const menu = document.createElement('div')
  menu.className = 'lm-spell-menu'
  menu.setAttribute('role', 'menu')
  menu.setAttribute('aria-label', 'Sugestões para ' + word)
  const abort = new AbortController()
  const options = { signal: abort.signal, capture: true }
  const close = closeMenu = () => {
    abort.abort()
    menu.remove()
    closeMenu = null
  }
  const buttons = []
  function item(text, run, before = null) {
    const button = document.createElement('button')
    button.textContent = text
    button.setAttribute('role', 'menuitem')
    button.onclick = () => {
      close()
      run()
      view.focus()
    }
    menu.insertBefore(button, before)
    if (before) buttons.splice(buttons.length - 1, 0, button)
    else buttons.push(button)
  }
  const label = document.createElement('div')
  label.textContent = 'Buscando sugestões…'
  const separator = document.createElement('hr')
  menu.append(label, separator)
  item('Ignorar nesta sessão', () => {
    ignored.add(word.toLowerCase())
    const marks = instance.decorations.update({
      filter: (a, b) => !ignored.has(view.state.sliceDoc(a, b).normalize('NFC').replaceAll('’', "'").toLowerCase())
    })
    view.dispatch({ effects: updateMarks.of(marks) })
  })
  document.body.append(menu)
  function place() {
    menu.style.left = Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, event.clientX)) + 'px'
    menu.style.top = Math.max(8, Math.min(innerHeight - menu.offsetHeight - 8, event.clientY)) + 'px'
    buttons[0].focus({ preventScroll: true })
  }
  place()
  consult({ word }).then(choices => {
    if (!menu.isConnected) return
    label.textContent = choices.length ? 'Sugestões' : 'Sem sugestões'
    for (const insert of choices) item(insert, () => {
      view.dispatch({
        changes: { from, to, insert }, selection: { anchor: from + insert.length },
        userEvent: 'input.spelling', annotations: isolateHistory.of('full')
      })
    }, separator)
    place()
  })
  document.addEventListener('pointerdown', e => { if (!menu.contains(e.target)) close() }, options)
  window.addEventListener('resize', close, options)
  window.addEventListener('blur', close, { signal: abort.signal })
  view.scrollDOM.addEventListener('scroll', close, options)
  menu.addEventListener('contextmenu', e => e.preventDefault())
  menu.addEventListener('keydown', e => {
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault()
      close()
      view.focus()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = buttons.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1)
      buttons[(next + buttons.length) % buttons.length].focus()
    }
  })
  return true
}
