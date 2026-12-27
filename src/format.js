import { EditorSelection } from '@codemirror/state'
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { isolateHistory } from '@codemirror/commands'

const inline = {
  bold:   ['StrongEmphasis', '**', 'negrito'],
  italic: ['Emphasis', '*', 'itálico'],
  strike: ['Strikethrough', '~~', 'riscado'],
  code:   ['InlineCode', '`', 'código'],
  math:   ['InlineMath', '$', 'x^2'],
  link:   ['Link', '[', 'texto'],
  image:  ['Image', '![', 'descrição']
}
const prefixes = {
  h1: ['# ', 'Título'], h2: ['## ', 'Subtítulo'], h3: ['### ', 'Seção'],
  paragraph: ['', ''], quote: ['> ', 'Citação'], bullet: ['- ', 'Item'],
  number: ['1. ', 'Item'], task: ['- [ ] ', 'Tarefa']
}

function replace(range, from, to, insert, start, end) {
  const anchor = from + start, head = from + end
  return {
    changes: { from, to, insert },
    range: range.anchor > range.head
      ? EditorSelection.range(head, anchor) : EditorSelection.range(anchor, head)
  }
}

function containing(state, range, kind) {
  const tree = ensureSyntaxTree(state, range.to, 10) || syntaxTree(state)
  for (let n = tree.resolve(range.from, 1); n; n = n.parent) {
    if (n.name === kind && n.to >= range.to) return n
  }
}

// Remove delimiters separately so a cursor inside the marked text stays there.
function unwrap(state, range, node, from, to) {
  const changes = state.changes([{ from: node.from, to: from }, { from: to, to: node.to }])
  return { changes, range: range.map(changes, 1) }
}

function backticks(text, minimum) {
  let size = minimum
  for (const m of text.matchAll(/`+/g)) size = Math.max(size, m[0].length + 1)
  return '`'.repeat(size)
}

function mark(state, range, action, value) {
  const [kind, marker, placeholder] = inline[action]
  const link = action === 'link' || action === 'image'
  const node = containing(state, range, kind)
  if (node && !value) {
    let start = node.firstChild.to
    let end = link ? node.getChildren('LinkMark')[1].from : node.lastChild.from
    if (action === 'code' && /^ (?:`.*|.*`) $/s.test(state.sliceDoc(start, end))) {
      start++
      end--
    }
    return unwrap(state, range, node, start, end)
  }

  let { from, to } = range
  const raw = state.sliceDoc(from, to)
  let text = raw.trim() || placeholder
  // Do not swallow the space or newline included by a double-click selection.
  if (raw) {
    from += raw.length - raw.trimStart().length
    to = raw.trim() ? from + text.length : from
  }
  if (link) {
    if (node) {
      text = state.sliceDoc(node.firstChild.to, node.getChildren('LinkMark')[1].from)
      from = node.from
      to = node.to
    }
    const dest = value
      ? String(value).replace(/\\/g, '/').replace(/[\s()<>]/gu, c =>
        c === '(' ? '%28' : c === ')' ? '%29' : encodeURIComponent(c))
      : action === 'link' ? 'https://' : 'imagem.png'
    const lead = marker + text + ']('
    const start = value ? marker.length : lead.length
    return replace(range, from, to, lead + dest + ')', start, start + (value ? text.length : dest.length))
  }
  const d = action === 'code' ? backticks(text, 1) : marker
  const pad = action === 'code' && /^`|`$/.test(text) ? ' ' : ''
  const start = d.length + pad.length
  return replace(range, from, to, d + pad + text + pad + d, start, start + text.length)
}

function linePrefix(line, action) {
  const indent = /^[ \t]*/.exec(line.text)[0]
  const text = line.text.slice(indent.length)
  if (action === 'quote') {
    const prefix = /^>[ \t]?/.exec(text)?.[0] || ''
    return { from: line.from + indent.length, prefix, type: prefix ? 'quote' : '' }
  }
  const quote = /^(?:>[ \t]?)+/.exec(text)?.[0] || ''
  const mark = /^(#{1,6}|(?:[-+*]|\d{1,9}[.)])[ \t]+\[[ xX]\]|[-+*]|\d{1,9}[.)])(?:[ \t]+|$)/.exec(text.slice(quote.length))
  const token = mark?.[1] || ''
  const type = token.startsWith('#') ? 'h' + token.length
    : token.endsWith(']') ? 'task' : /^\d/.test(token) ? 'number' : token ? 'bullet' : ''
  const keepQuote = action !== 'paragraph'
  return {
    from: line.from + indent.length + (keepQuote ? quote.length : 0),
    prefix: (keepQuote ? '' : quote) + (mark?.[0] || ''),
    type
  }
}

function lastLine(doc, { from, to }) {
  // A selection ending at the start of the next line excludes that line.
  return doc.lineAt(to > from ? to - 1 : to)
}

// Changing the style of a Setext title must also remove its underline. A bare
// "---" on the next line would otherwise turn into an unintended thematic break.
function setextStyle(state, first, last, action, range) {
  const { doc } = state
  let heading = syntaxTree(state).resolve(first.from + first.text.search(/\S|$/), 1)
  while (heading && !heading.name.startsWith('SetextHeading')) heading = heading.parent
  if (!heading || heading.parent?.name !== 'Document') return
  const underline = doc.lineAt(heading.to)
  if (last.number > underline.number) return
  const clear = action === 'paragraph' || action === 'h' + heading.name.at(-1)
  const edits = []
  if (!clear) {
    edits.push({ from: heading.from, insert: prefixes[action][0] })
    for (let i = doc.lineAt(heading.from).number + 1; i < underline.number; i++) {
      const line = doc.line(i)
      edits.push({ from: line.from - 1, to: line.from + line.text.search(/\S|$/), insert: ' ' })
    }
  }
  edits.push({ from: underline.from - 1, to: underline.to })
  const changes = state.changes(edits)
  return { changes, range: range.map(changes, 1) }
}

function lines(state, range, action) {
  const { doc } = state
  const first = doc.lineAt(range.from), last = lastLine(doc, range)
  if (action === 'paragraph' || action.startsWith('h')) {
    const result = setextStyle(state, first, last, action, range)
    if (result) return result
  }
  const rows = []
  for (let i = first.number; i <= last.number; i++) {
    const line = doc.line(i)
    if (first.number !== last.number && !line.text.trim()) continue
    rows.push({ line, ...linePrefix(line, action) })
  }

  const clear = action === 'paragraph' || rows.every(row => row.type === action)
  const edits = []
  let number = 0
  for (const { line, from, prefix, type } of rows) {
    const to = from + prefix.length
    let insert = clear ? '' : action === 'number' ? (++number) + '. ' : prefixes[action][0]
    if (!clear && type === action && action !== 'number') insert = prefix
    if (!clear && first.number === last.number && to === line.to) {
      const label = prefixes[action][1]
      return replace(range, from, to, insert + label, insert.length, insert.length + label.length)
    }
    if (insert !== prefix) edits.push({ from, to, insert })
    if (type.startsWith('h')) {
      const closing = /[ \t]+#+[ \t]*$/.exec(line.text.slice(to - line.from))
      if (closing) edits.push({ from: to + closing.index, to: line.to })
    }
  }
  const changes = state.changes(edits)
  return { changes, range: range.map(changes, 1) }
}

function table(text) {
  const rows = text ? text.split('\n').map(row => row.split('\t').map(cell =>
    cell.trim().replace(/(?<!\\)\|/g, '\\|'))) : [['Coluna 1', 'Coluna 2']]
  // A very wide row pasted among short ones must not expand into a huge matrix.
  for (const cells of rows) if (cells.length > 64) cells.push(cells.splice(63).join('\t'))
  const width = rows.reduce((w, r) => Math.max(w, r.length), 2)
  const row = cells => '| ' + Array.from({ length: width }, (_, i) => cells[i] || '').join(' | ') + ' |'
  const [header, ...body] = rows
  if (!body.length) body.push(['', ''])
  return { text: [row(header), row(Array(width).fill('---')), ...body.map(row)].join('\n'), size: header[0].length }
}

function block(state, range, action) {
  const { doc } = state
  let { from, to } = range
  if (action === 'fence' || action === 'equation') {
    const node = containing(state, range, action === 'fence' ? 'FencedCode' : 'DisplayMath')
    if (node && ['CodeMark', 'MathMark'].includes(node.lastChild?.name) && node.firstChild.from !== node.lastChild.from) {
      if (action === 'equation') {
        const start = node.firstChild.to, end = node.lastChild.from
        const a = start + (state.sliceDoc(start, start + 1) === '\n' ? 1 : 0)
        const b = end - (state.sliceDoc(end - 1, end) === '\n' ? 1 : 0)
        return unwrap(state, range, node, a, Math.max(a, b))
      }
      const start = doc.lineAt(node.from).to + 1
      return unwrap(state, range, node, start, Math.max(start, doc.lineAt(node.lastChild.from).from - 1))
    }
  }
  if (action === 'rule' || (range.empty && from > doc.lineAt(from).from)) {
    from = to = lastLine(doc, range).to
  }
  const selected = state.sliceDoc(from, to).replace(/\n$/, '')
  if (to > from && doc.lineAt(to).from === to) to--
  let body, offset, size
  if (action === 'fence' || action === 'equation') {
    const text = selected || (action === 'equation' ? 'E = mc^2' : 'código')
    const marker = action === 'equation' ? '$$' : backticks(text, 3)
    body = marker + '\n' + text + '\n' + marker
    offset = marker.length + 1
    size = text.length
  } else if (action === 'table') {
    const t = table(selected)
    body = t.text
    offset = 2
    size = t.size
  } else {
    body = to < doc.length ? '---\n' : '---\n\n'
    offset = body.length
    size = 0
  }
  // A blank line before a horizontal rule prevents a Setext heading.
  const before = state.sliceDoc(Math.max(0, from - 2), from)
  const after = state.sliceDoc(to, Math.min(doc.length, to + 2))
  const lead = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'
  const tail = !after || after.startsWith('\n\n') || action === 'rule' ? '' : after.startsWith('\n') ? '\n' : '\n\n'
  const start = lead.length + offset
  return replace(range, from, to, lead + body + tail, start, start + size)
}

export function format(view, action, value) {
  const { state } = view
  const command = Object.hasOwn(inline, action) ? mark : Object.hasOwn(prefixes, action)
    ? lines : ['fence', 'equation', 'table', 'rule'].includes(action) ? block : null
  if (!command || state.readOnly) return false
  view.dispatch({
    ...state.changeByRange(range => command(state, range, action, value)),
    annotations: isolateHistory.of('full'), scrollIntoView: true, userEvent: 'input.format'
  })
  view.focus()
  return true
}

const hidden = new Set(['HeaderMark', 'QuoteMark', 'EmphasisMark', 'StrikethroughMark', 'CodeMark',
  'LinkMark', 'LinkTitle', 'LinkLabel', 'HTMLTag', 'MathMark'])

function headingText(state, node) {
  let text = '', pos = node.from
  node.cursor().iterate(part => {
    if (hidden.has(part.name) || (part.name === 'URL' && part.node.parent.name !== 'Autolink')
        || part.name === 'Escape') {
      text += state.sliceDoc(pos, part.from)
      pos = part.name === 'Escape' ? part.from + 1 : part.to
      return false
    }
  })
  return (text + state.sliceDoc(pos, node.to)).replace(/\s+/g, ' ').trim()
}

export function outline(state) {
  const tree = ensureSyntaxTree(state, state.doc.length, 8) || syntaxTree(state)
  const headings = []
  tree.iterate({
    enter(ref) {
      if (['Paragraph', 'FencedCode', 'CodeBlock', 'HTMLBlock', 'Table'].includes(ref.name)) return false
      const match = /^(?:ATX|Setext)Heading([1-6])$/.exec(ref.name)
      if (!match) return
      const text = headingText(state, ref.node)
      if (text) headings.push({ level: Number(match[1]), text, from: state.doc.lineAt(ref.from).from })
      return false
    }
  })
  return headings
}
