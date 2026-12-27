import { Prec } from '@codemirror/state'
import { Decoration, ViewPlugin, WidgetType, keymap } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import { autocompletion, acceptCompletion, insertCompletionText, pickedCompletion } from '@codemirror/autocomplete'
import { tokens, excluded, boundary, key, stem, parent, slash } from './note-parser.js'
export { scanNotes, resolveNote } from './note-parser.js'

const tagPattern = /^[\p{L}\p{M}\p{N}_-]+(?:\/[\p{L}\p{M}\p{N}_-]+)*$/u
const fold = s => key(s).normalize('NFD').replace(/\p{M}/gu, '')

function insert(view, completion, from, to) {
  const { state } = view
  const tail = state.sliceDoc(to, state.doc.lineAt(to).to)
  let text = completion.value
  if (text.startsWith('[[')) {
    // Replacing only the file name in an existing link preserves its anchor
    // and alias, and consumes the existing closing brackets just once.
    const end = /^[^\[\]#|]*([#|][^\[\]]*)?\]\]/.exec(tail)
    if (end) {
      text = text.slice(0, -2) + (end[1] || '') + ']]'
      to += end[0].length
    } else if (tail.startsWith(']')) to++
  } else if (state.sliceDoc(from, from + 1) === '#') {
    to += /^[\p{L}\p{M}\p{N}_/-]*/u.exec(tail)[0].length
  }
  view.dispatch({ ...insertCompletionText(state, text, from, to), annotations: pickedCompletion.of(completion) })
}

export function noteCompletions(ctx, api) {
  const { state, pos } = ctx
  const line = state.doc.lineAt(pos)
  const before = line.text.slice(0, pos - line.from)
  const note = /\[\[([^\[\]#|]*)$/.exec(before)
  const tag = /#([\p{L}\p{M}\p{N}_/-]*)$/u.exec(before)
  if (!ctx.explicit && !note && !tag) return null
  const token = note || tag
  const from = token ? line.from + token.index : pos
  if (tag && !note && (boundary.test(before[tag.index - 1] || '') || /\[\[[^\[\]]*$/.test(before))) return null
  if (note && before[note.index - 1] === '!') return null
  // Check the opening delimiter, not the cursor in a partially parsed link.
  for (let n = syntaxTree(state).resolve(from, from === line.to ? -1 : 1); n; n = n.parent) {
    if (n.name === 'HeaderMark' && line.text.trim() === '#') continue
    if (excluded.has(n.name) || n.name === 'Link') return null
  }
  const query = fold(token?.[1] || '')
  const options = []
  if (note || !tag) {
    const files = api.files(), current = slash(api.current() || '')
    const counts = new Map()
    for (const f of files) {
      const name = key(stem(f.name))
      counts.set(name, (counts.get(name) || 0) + 1)
    }
    for (const f of files) {
      const path = slash(f.relative), name = stem(f.name)
      if (path === current || /[#|\[\]]/.test(path) || !fold(stem(path)).includes(query)) continue
      const unique = counts.get(key(name)) === 1 && name === stem(name)
      const target = unique ? name : (path.includes('/') ? '' : '/') + path
      options.push({ label: name, detail: unique ? (parent(path).slice(0, -1) || 'Nota') : path,
        value: '[[' + target + ']]', apply: insert, type: 'text' })
    }
  }
  if (!note) {
    for (const tag of api.tags()) {
      if (!tagPattern.test(tag) || !fold(tag).includes(query)) continue
      options.push({ label: '#' + tag, value: '#' + tag, apply: insert, type: 'keyword' })
    }
  }
  if (!options.length) return null
  if (query) {
    const priority = o => fold(o.label.replace(/^#/, '')).startsWith(query) ? 0 : 1
    options.sort((a, b) => priority(a) - priority(b))
  }
  return { from, options, filter: false }
}

class NoteWidget extends WidgetType {
  constructor(link, open) { super(); this.link = link; this.open = open }
  eq(other) {
    return this.open === other.open && this.link.target === other.link.target &&
      this.link.alias === other.link.alias && this.link.heading === other.link.heading
  }
  toDOM(view) {
    const { target, alias, heading } = this.link
    const el = document.createElement('span')
    el.className = 'lm-wiki'
    el.textContent = alias || (target && heading ? target + ' › ' + heading : target || heading)
    el.title = (target || 'Nesta nota') + (heading ? ' › ' + heading : '') + ' · Alt + clique para editar'
    el.setAttribute('role', 'link')
    el.tabIndex = 0
    el.addEventListener('mousedown', e => { if (e.button === 0) e.preventDefault() })
    el.addEventListener('click', e => {
      if (!e.altKey) return this.open(this.link)
      const anchor = view.posAtDOM(el) + 2
      view.dispatch({ selection: { anchor }, scrollIntoView: true })
      view.focus()
    })
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault()
        this.open(this.link)
      }
    })
    return el
  }
}

function render(view, api) {
  if (api.source()) return Decoration.none
  const { state } = view
  const tree = syntaxTree(state), ranges = []
  for (const { from: start, to: end } of view.visibleRanges) {
    for (const { from, to, link, tag } of tokens(state.sliceDoc(start, end), start, tree)) {
      if (link) {
        const active = state.selection.ranges.some(r => r.from < to && r.to > from)
        const deco = active ? Decoration.mark({ class: 'lm-wiki-source' })
          : Decoration.replace({ widget: new NoteWidget(link, api.open) })
        ranges.push(deco.range(from, to))
      } else {
        ranges.push(Decoration.mark({ class: 'lm-tag', attributes: {
          'data-lm-tag': tag, title: 'Ver notas com #' + tag + ' · Alt + clique para editar'
        } }).range(from, to))
      }
    }
  }
  return Decoration.set(ranges)
}

export function noteExtension(api) {
  const notes = ViewPlugin.fromClass(class {
    constructor(view) { this.decorations = render(view, api) }
    update(u) {
      if (u.docChanged || u.viewportChanged || u.selectionSet || syntaxTree(u.startState) !== syntaxTree(u.state)) {
        this.decorations = render(u.view, api)
      }
    }
  }, {
    decorations: p => p.decorations,
    eventHandlers: {
      mousedown(e, view) {
        const el = e.target.closest('[data-lm-tag]')
        if (!el || e.button !== 0 || api.source()) return false
        e.preventDefault()
        if (e.altKey) {
          const anchor = view.posAtCoords({ x: e.clientX, y: e.clientY })
          if (anchor != null) view.dispatch({ selection: { anchor } })
          view.focus()
        } else api.tag(el.dataset.lmTag)
        return true
      }
    }
  })
  return [
    notes,
    autocompletion({ override: [ctx => noteCompletions(ctx, api)], activateOnTypingDelay: 70,
      interactionDelay: 30, maxRenderedOptions: 24, icons: false }),
    Prec.highest(keymap.of([{ key: 'Tab', run: acceptCompletion }]))
  ]
}
