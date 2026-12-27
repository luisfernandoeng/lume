import { Prec, StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import { isolateHistory, undo, redo } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import { GFM } from '@lezer/markdown'
import MarkdownIt from 'markdown-it'
import DOMPurify from 'dompurify'
import { installInlineMath, mathSyntax, renderTex } from './math.js'
import {yamlSyntax,frontMatter,properties} from './frontmatter.js'
import {webAddress} from './external.js'
import './live.css'

// A newly opened document has a cursor at offset zero, even before focus.
// Show the first block as a preview until the user interacts with the editor.
const focusSignal = StateEffect.define()
const editing = StateField.define({
  create: () => false,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(focusSignal)) return effect.value
    return value || tr.docChanged || !!tr.selection
  }
})

export const markdownSupport = [
  markdown({ extensions: [GFM, mathSyntax,yamlSyntax], completeHTMLTags: false }),
  editing, EditorView.focusChangeEffect.of((_, focused) => focusSignal.of(focused))
]

// All source positions are CodeMirror positions. Formatting never converts the
// document to HTML and back, so unsupported Markdown is also kept intact.
function selectedLines({ doc, selection }) {
  return selection.ranges.map(({ from, to }) => ({
    from: doc.lineAt(from).from, to: doc.lineAt(to).to
  }))
}

function intersects(lines, from, to = from) {
  return lines.some(line => line.from <= to && line.to >= from)
}

function movedLine(before, after) {
  if (before.selection === after.selection) return false
  const prev = selectedLines(before), next = selectedLines(after)
  return prev.length !== next.length ||
    prev.some(({ from, to }, i) => from !== next[i].from || to !== next[i].to)
}

class TaskBox extends WidgetType {
  constructor(checked) { super(); this.checked = checked }
  eq(other) { return other.checked === this.checked }
  toDOM(view) {
    const box = document.createElement('input')
    box.className = 'lm-box'
    box.type = 'checkbox'
    box.tabIndex = -1
    box.checked = this.checked
    box.disabled = view.state.readOnly
    box.setAttribute('aria-label', this.checked ? 'Reabrir tarefa' : 'Concluir tarefa')
    box.addEventListener('mousedown', e => e.preventDefault())
    box.addEventListener('change', () => {
      // The same widget may be reused after an edit above this line.
      const pos = view.posAtDOM(box)
      if (view.state.readOnly || !/^\[[ xX]\]$/.test(view.state.sliceDoc(pos, pos + 3))) return
      view.dispatch({
        changes: { from: pos + 1, to: pos + 2, insert: box.checked ? 'x' : ' ' },
        userEvent: 'input.toggle'
      })
    })
    return box
  }
}

class Bullet extends WidgetType {
  eq() { return true }
  ignoreEvent() { return false }
  toDOM() {
    const el = document.createElement('span')
    el.className = 'lm-bullet'
    el.textContent = '•'
    return el
  }
}

class Picture extends WidgetType {
  constructor(src, alt, resolveImage) {
    super()
    this.src = src
    this.alt = alt
    this.resolveImage = resolveImage
  }
  eq(other) { return other.src === this.src && other.alt === this.alt && other.resolveImage === this.resolveImage }
  ignoreEvent() { return false }
  toDOM(view) {
    const el = document.createElement('span')
    el.className = 'lm-picture'
    el.textContent = 'Imagem · ' + (this.alt || this.src.slice(0, 90))
    el.title = 'Clique para editar a imagem'
    // Never ask the browser to navigate to an address taken from a document.
    const raster = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,/i
    Promise.resolve().then(() => raster.test(this.src) ? this.src : this.resolveImage?.(this.src))
      .then(data => {
        if (!el.isConnected || !raster.test(data)) return
        const img = document.createElement('img')
        img.alt = this.alt
        img.draggable = false
        img.onload = () => {
          if (!el.isConnected) return
          el.replaceChildren(img)
          view.requestMeasure()
        }
        img.src = data
      }).catch(() => { /* Keep the editable caption if the file is missing. */ })
    return el
  }
}

// No navigation is allowed in the WebView itself. Only an explicit action on
// a validated HTTP(S) target can reach the native system browser handler.
const tables = new MarkdownIt({ html: false }).use(installInlineMath)
tables.renderer.rules.link_open = (tokens,i) => {
  const url=webAddress(tokens[i].attrGet('href'))
  if(!url) return '<span>'
  const safe=tables.utils.escapeHtml(url)
  return '<span class="lm-link" role="link" tabindex="0" data-web="'+safe+'" title="'+safe+' · Alt + clique para editar">'
}
tables.renderer.rules.link_close = () => '</span>'
tables.renderer.rules.image = (tokens, i) => tables.utils.escapeHtml(tokens[i].content)

let activeCell
export function hasPendingCell() { return !!activeCell?.dirty }
export function commitCell() { activeCell?.finish(true) }
function cellStatus() { window.dispatchEvent(new Event('lume:cellstatus')) }

// Preserve the existing Markdown delimiters, whitespace and neighboring cells.
// Only add a missing delimiter if the edited edge cell would otherwise vanish.
function cellSource(line, column) {
  const text = line.text
  const pipes = [...text.matchAll(/(\\*)\|/g)].filter(m => m[1].length % 2 === 0)
    .map(m => m.index + m[1].length)
  const open = pipes.length && !text.slice(0, pipes[0]).trim()
  const close = pipes.length && !text.slice(pipes.at(-1) + 1).trim()
  if (!open) pipes.unshift(-1)
  if (!close) pipes.push(text.length)
  const left = pipes[column], right = pipes[column + 1]
  if (right == null) {
    // GFM pads short rows with empty cells. Materialize one only on edit.
    const from = line.from + text.trimEnd().length
    return { from, to: from, value: '', insert: value =>
      (close ? ' ' : ' | ') + ' | '.repeat(column + 1 - pipes.length) + value + (close ? ' |' : '') }
  }
  const raw = text.slice(left + 1, right)
  const value = raw.trim()
  const leading = value ? raw.length - raw.trimStart().length : Math.floor(raw.length / 2)
  const from = line.from + left + 1 + leading
  return { from, to: from + value.length, value, insert(next) {
    if (left === -1 && (!next || /^(?:>|(?:#{1,6}|[+*-]|\d+[.)])(?:\s|$)|\$\$|~{3}|\x60{3})/.test(next))) next = '| ' + next
    if (right === text.length && (!next || next === '| ')) next += ' |'
    if (next.endsWith('\\') && from + value.length === line.from + right) next += ' '
    return next
  } }
}

function tableAt(view, start) {
  return [...view.dom.querySelectorAll('.lm-table')].find(el => view.posAtDOM(el) === start)
}

function editCell(view, start, row, col, source = false) {
  const table = tableAt(view, start)
  const grid = table?.querySelector('table')
  const cell = grid?.rows[row]?.cells[col]
  if (!cell) return
  const { doc } = view.state
  const line = doc.line(doc.lineAt(start).number + row + (row ? 1 : 0))
  const part = cellSource(line, col)
  if (source || view.state.readOnly) {
    view.dispatch({ selection: { anchor: part.from }, scrollIntoView: true })
    view.focus()
    return
  }
  const field = document.createElement('input')
  field.className = 'lm-cell-input'
  field.value = part.value
  field.spellcheck = false
  field.autocomplete = 'off'
  field.setAttribute('aria-label', 'Editar célula da linha ' + (row + 1) + ', coluna ' + (col + 1))
  field.title = 'Enter confirma · Esc cancela · Tab avança'
  const controller = new AbortController()
  const options = { capture: true, signal: controller.signal }
  const session = activeCell = { table, dirty: false, finish }
  function finish(apply, keyboard = false, step = 0) {
    if (activeCell !== session) return
    activeCell = null
    controller.abort()
    field.remove()
    const changed = apply && session.dirty && view.state.doc === doc && !view.state.readOnly
    if (changed) {
      const value = field.value.trim().replace(/(\\*)\|/g, (_, slashes) =>
        slashes + (slashes.length % 2 ? '|' : '\\|'))
      const insert = part.insert(value)
      if (insert !== part.value) view.dispatch({
        changes: { from: part.from, to: part.to, insert },
        annotations: isolateHistory.of('full'), effects: focusSignal.of(false),
        userEvent: 'input.table'
      })
    }
    if (session.dirty) cellStatus()
    if (!keyboard || view.destroyed) return
    const width = grid.rows[0].cells.length
    const index = row * width + col + step
    if (step && index >= 0 && index < width * grid.rows.length) {
      editCell(view, start, Math.floor(index / width), index % width)
      return
    }
    const current = tableAt(view, start)
    if (current) current.focus({ preventScroll: true })
  }
  field.addEventListener('input', () => {
    const dirty = field.value.trim() !== part.value
    if (session.dirty !== dirty) { session.dirty = dirty; cellStatus() }
  })
  field.addEventListener('blur', () => queueMicrotask(() => finish(true)))
  window.addEventListener('pointerdown', e => {
    if (!table.contains(e.target)) finish(true)
  }, options)
  window.addEventListener('keydown', e => {
    if (e.target !== field || e.isComposing || !['Enter', 'Tab', 'Escape'].includes(e.key)) return
    e.preventDefault()
    e.stopPropagation()
    finish(e.key !== 'Escape', true, e.key === 'Tab' ? (e.shiftKey ? -1 : 1) : 0)
  }, options)
  cell.append(field)
  field.focus({ preventScroll: true })
  field.select()
  field.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

class TablePreview extends WidgetType {
  constructor(source) { super(); this.source = source }
  eq(other) { return other.source === this.source }
  toDOM(view) {
    const el = document.createElement('div')
    el.className = 'lm-table'
    el.title = 'Clique para editar a célula · Alt + clique para editar o Markdown'
    el.tabIndex = -1
    el.append(DOMPurify.sanitize(tables.render(this.source).trim(), {
      RETURN_DOM_FRAGMENT: true, FORBID_TAGS: ['style', 'img', 'form', 'a']
    }))
    el.addEventListener('mousedown', e => {
      if (!e.target.closest('.lm-cell-input')) e.preventDefault()
    })
    el.addEventListener('click', e => {
      if (e.target.closest('.lm-cell-input')) return
      const cell = e.target.closest('td, th')
      const row = cell?.parentElement.rowIndex, col = cell?.cellIndex
      const start = view.posAtDOM(el)
      commitCell()
      if (cell) editCell(view, start, row, col, e.altKey)
    })
    el.addEventListener('keydown', e => {
      if (e.target !== el || !(e.ctrlKey || e.metaKey)) return
      const key = e.key.toLowerCase()
      if (key !== 'z' && key !== 'y') return
      e.preventDefault()
      const start = view.posAtDOM(el)
      if (key === 'y' || e.shiftKey) redo(view)
      else undo(view)
      const current = tableAt(view, start)
      if (current) current.focus({ preventScroll: true })
      else view.focus()
    })
    return el
  }
  destroy(el) {
    const session = activeCell
    if (session?.table === el) queueMicrotask(() => session.finish(true))
  }
}

class Formula extends WidgetType {
  constructor(source, display) { super(); this.source = source; this.display = display }
  eq(other) { return other.source === this.source && other.display === this.display }
  toDOM(view) {
    const el = document.createElement(this.display ? 'div' : 'span')
    el.className = this.display ? 'lm-formula lm-display' : 'lm-formula'
    el.title = 'Clique para editar a fórmula'
    const first = this.source.indexOf('$') + (this.display ? 2 : 1)
    const content = this.source.slice(first, this.source.lastIndexOf('$') - (this.display ? 1 : 0))
    const html = renderTex(content, this.display)
    if (html) el.innerHTML = html
    else el.textContent = this.source
    el.addEventListener('click', () => {
      const anchor = view.posAtDOM(el) + first + content.match(/^\s*/)[0].length
      view.dispatch({ selection: { anchor }, scrollIntoView: true })
      view.focus()
    })
    return el
  }
}

class Properties extends WidgetType {
  constructor(text) {super();this.text=text}
  eq(other) {return this.text===other.text}
  toDOM(view) {
    const data=properties(frontMatter(this.text)?.source||'')
    const button=document.createElement('button')
    button.className='lm-properties'
    button.title='Editar propriedades YAML'
    const name=document.createElement('strong'), detail=document.createElement('span')
    name.textContent='Propriedades'
    detail.textContent=data.invalid?'Revisar YAML':data.count+' campo'+(data.count===1?'':'s')
    if(data.tags.length) detail.textContent+='   ·   '+data.tags.slice(0,3).map(t=>'#'+t).join('  ')
    button.append(name,detail)
    button.onmousedown=e=>e.preventDefault()
    button.onclick=()=>{
      view.dispatch({selection:{anchor:view.state.doc.line(2).from},scrollIntoView:true})
      view.focus()
    }
    return button
  }
}

// Only direct decorations can replace line breaks. Keep these separate
// from the inline decorations, which only examine the current viewport.
function blockDecorations(state) {
  const ranges = [], active = state.field(editing) ? selectedLines(state) : []
  for (let n = syntaxTree(state).topNode.firstChild; n; n = n.nextSibling) {
    if(n.name==='FrontMatter' && !intersects(active,n.from,n.to)) {
      const widget=new Properties(state.doc.sliceString(n.from,n.to))
      ranges.push(Decoration.replace({block:true,widget}).range(n.from,n.to))
      continue
    }
    if ((n.name !== 'Table' && n.name !== 'DisplayMath') ||
        intersects(active, n.from, n.to) || n.to - n.from > 65536) continue
    const from = state.doc.lineAt(n.from).from, to = state.doc.lineAt(n.to).to
    const source = state.doc.sliceString(from, to)
    const widget = n.name === 'Table' ? new TablePreview(source) : new Formula(source, true)
    ranges.push(Decoration.replace({ block: true, widget }).range(from, to))
  }
  return Decoration.set(ranges)
}

const blockField = StateField.define({
  create: blockDecorations,
  update(value, tr) {
    if (tr.docChanged || tr.state.field(editing) !== tr.startState.field(editing) ||
        syntaxTree(tr.state) !== syntaxTree(tr.startState) ||
        movedLine(tr.startState, tr.state)) return blockDecorations(tr.state)
    return value
  },
  provide: field => EditorView.decorations.from(field)
})

// CodeMirror normally moves past a block widget. Make its first or last line
// editable with the arrow keys, preserving movement within wrapped text.
function enterBlock(down, extend = false) {
  return view => {
    const { state } = view, { doc, selection } = state
    const range = selection.main
    if (selection.ranges.length !== 1 || (!extend && !range.empty)) return false
    const line = doc.lineAt(range.head)
    const edge = down ? line.to + 1 : line.from - 1
    if (edge < 0 || edge > doc.length) return false
    let adjacent = false
    state.field(blockField).between(edge, edge, () => { adjacent = true })
    if (!adjacent) return false
    const moved = view.moveVertically(range, down).head
    if (moved !== range.head && moved >= line.from && moved <= line.to) return false
    const next = doc.lineAt(edge)
    const head = next.from + Math.min(next.length, range.head - line.from)
    view.dispatch({
      selection: { head, anchor: extend ? range.anchor : head },
      scrollIntoView: true, userEvent: 'select'
    })
    return true
  }
}

const blockKeys = Prec.high(keymap.of([
  { key: 'ArrowUp', run: enterBlock(false), shift: enterBlock(false, true) },
  { key: 'ArrowDown', run: enterBlock(true), shift: enterBlock(true, true) }
]))

const inline = {
  StrongEmphasis: 'lm-strong', Emphasis: 'lm-italic',
  Strikethrough: 'lm-strike', InlineCode: 'lm-inline-code'
}

function renderLines(view, resolveImage) {
  const { state, viewport } = view
  const { doc } = state
  const active = view.hasFocus || !state.selection.main.empty ? selectedLines(state) : []
  const ranges = [], lines = new Map()
  const lineClass = (pos, cls) => {
    if (!lines.has(pos)) lines.set(pos, new Set())
    lines.get(pos).add(cls)
  }
  const mark = (from, to, cls) => {
    if (from < to) ranges.push(Decoration.mark({ class: cls }).range(from, to))
  }
  const webLink=(from,to,value)=>{
    const url=webAddress(tables.utils.unescapeAll(value))
    if(!url || from>=to) return false
    ranges.push(Decoration.mark({class:'lm-link',attributes:{
      'data-web':url,title:url+' · Alt + clique para editar',role:'link',tabindex:'0'
    }}).range(from,to))
    return true
  }
  const replace = (from, to, widget) => {
    if (from < to && to <= doc.lineAt(from).to)
      ranges.push(Decoration.replace({ widget }).range(from, to))
  }
  const marker = (from, to, consumeSpace = false) => {
    if (intersects(active, from, to)) mark(from, to, 'lm-marker')
    else {
      const space = consumeSpace && /[ \t]/.test(doc.sliceString(to, to + 1))
      replace(from, to + (space ? 1 : 0))
    }
  }
  const block = (from, to, cls) => {
    const start = doc.lineAt(Math.max(viewport.from, from)).number
    const end = doc.lineAt(Math.min(viewport.to, to)).number
    for (let i = start; i <= end; i++) lineClass(doc.line(i).from, cls)
  }

  syntaxTree(state).iterate({
    from: viewport.from, to: viewport.to,
    enter(node) {
      const { name, from, to } = node
      if (inline[name]) return mark(from, to, inline[name])
      if (/^(?:ATX|Setext)Heading[1-6]$/.test(name)) {
        const end = name.startsWith('Setext') ? node.node.lastChild.from - 1 : to
        block(from, Math.max(from, end), 'lm-heading lm-h' + name.at(-1))
        return
      }
      switch (name) {
        case 'HeaderMark':
        case 'QuoteMark':
          marker(from, to, true)
          break
        case 'EmphasisMark':
        case 'StrikethroughMark':
        case 'CodeMark':
          marker(from, to)
          break
        case 'Escape':
          marker(from, from + 1)
          break
        case 'Blockquote':
          block(from, to, 'lm-quote')
          break
        case 'ListMark': {
          const task = node.node.nextSibling
          if (intersects(active, from)) mark(from, to, 'lm-marker')
          else if (task?.name === 'Task') replace(from, task.from)
          else if (to - from === 1) replace(from, to, new Bullet())
          else mark(from, to, 'lm-number')
          break
        }
        case 'TaskMarker': {
          const done = doc.sliceString(from + 1, from + 2) !== ' '
          if (intersects(active, from)) mark(from, to, 'lm-marker')
          else {
            replace(from, to, new TaskBox(done))
            if (done) mark(to, node.node.parent.to, 'lm-done')
          }
          break
        }
        case 'HorizontalRule':
          if (!intersects(active, from)) {
            lineClass(doc.lineAt(from).from, 'lm-rule')
            replace(from, to)
          }
          break
        case 'FrontMatter':
        case 'FencedCode':
        case 'CodeBlock':
          block(from, to, 'lm-code')
          lineClass(doc.lineAt(from).from, 'lm-code-start')
          lineClass(doc.lineAt(to).from, 'lm-code-end')
          if (name === 'FencedCode') {
            for (const fence of node.node.getChildren('CodeMark')) {
              if (!intersects(active, fence.from)) lineClass(doc.lineAt(fence.from).from, 'lm-fence')
            }
          }
          break
        case 'Table':
        case 'DisplayMath':
          block(from, to, 'lm-block-source')
          return false
        case 'InlineMath':
          if (!active.length || !state.selection.ranges.some(r => r.from < to && r.to > from))
            replace(from, to, new Formula(doc.sliceString(from, to), false))
          return false
        case 'Image':
        case 'Link':
        case 'Autolink': {
          const [open, close] = node.node.getChildren('LinkMark')
          const url = node.node.getChild('URL')
          if (!open || !close || (!url && !node.node.getChild('LinkLabel'))) break
          if (name === 'Image') {
            if (!intersects(active, from, to) && url && doc.lineAt(from).to >= to) {
              const src = doc.sliceString(url.from, url.to).replace(/^<(.+)>$/, '$1')
              const alt = doc.sliceString(open.to, close.from)
              replace(from, to, new Picture(src, alt, resolveImage))
            }
            return false
          }
          if(!url || !webLink(open.to,close.from,doc.sliceString(url.from,url.to))) break
          if (!intersects(active, from, to) && close.from > open.to && doc.lineAt(close.from).to >= to) {
            replace(open.from, open.to)
            replace(close.from, to)
          }
          break
        }
        case 'URL':
          if (node.node.parent.name === 'Paragraph') webLink(from,to,doc.sliceString(from,to))
          break
        case 'HTMLBlock':
        case 'HTMLTag':
          return false
      }
    }
  })
  const last = doc.lineAt(viewport.to).number
  for (let i = doc.lineAt(viewport.from).number; i <= last; i++) {
    const line = doc.line(i)
    if (!line.length && !lines.has(line.from)) lineClass(line.from, 'lm-gap')
  }
  for (const [pos, classes] of lines) {
    ranges.push(Decoration.line({ class: [...classes].join(' ') }).range(pos))
  }
  return Decoration.set(ranges, true)
}

function visibleDecorations(render) {
  return ViewPlugin.fromClass(class {
    constructor(view) { this.decorations = render(view) }
    update(update) {
      if (update.docChanged || update.viewportChanged || update.focusChanged || update.selectionSet ||
          syntaxTree(update.startState) !== syntaxTree(update.state)) {
        this.decorations = render(update.view)
      }
    }
  }, { decorations: plugin => plugin.decorations })
}

export function livePreview(resolveImage) {
  return [blockField, blockKeys, visibleDecorations(view => renderLines(view, resolveImage))]
}

// The paragraph under the caret stays legible, including explicit hard wraps.
export const focusMode = [
  EditorView.editorAttributes.of({ class: 'lm-focus' }),
  visibleDecorations(({ state, viewport }) => {
    const { doc } = state
    const active = selectedLines(state)
    const selected = Decoration.line({ class: 'lm-current' })
    const ranges = []
    const tree = syntaxTree(state)
    for (const { head } of state.selection.ranges) {
      const side = doc.lineAt(head).from === head ? 1 : -1
      for (let n = tree.resolve(head, side); n; n = n.parent) {
        if (['Paragraph', 'Task', 'FencedCode', 'CodeBlock', 'Table', 'DisplayMath'].includes(n.name)) {
          active.push(n)
          break
        }
      }
    }
    const last = doc.lineAt(viewport.to).number
    for (let i = doc.lineAt(viewport.from).number; i <= last; i++) {
      const line = doc.line(i)
      if (intersects(active, line.from, line.to)) ranges.push(selected.range(line.from))
    }
    return Decoration.set(ranges)
  })
]
