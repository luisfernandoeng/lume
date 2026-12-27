function escaped(text, pos) {
  let i = pos
  while (i > 0 && text[i - 1] === '\\') i--
  return (pos - i) % 2 !== 0
}

// Inline delimiters hug their contents. Keep prices such as R$10, $5 and
// $12.50 literal, and don't cross a newline or a code span to find a match.
export function inlineMathEnd(text, pos) {
  if (text[pos] !== '$' || text[pos - 1] === '$' || escaped(text, pos) ||
      !text[pos + 1] || /[\s$]/.test(text[pos + 1]) ||
      (/\d/.test(text[pos + 1]) && /[a-z]/i.test(text[pos - 1] || ''))) return -1
  for (let i = pos + 1; i < text.length; i++) {
    if (text[i] === '\\' && !/[\n\r]/.test(text[i + 1])) { i++; continue }
    if (text[i] === '\n' || text[i] === '\r' || text.charCodeAt(i) === 96) break
    if (text[i] === '$') {
      if (/\d/.test(text[pos + 1]) &&
          /^\d[\d.,]*\s+\p{L}{2,}/u.test(text.slice(pos + 1, i))) return -1
      return !/\s/.test(text[i - 1]) && !/[$\d]/.test(text[i + 1]) ? i + 1 : -1
    }
  }
  return -1
}

function formula(cx, from, to, display) {
  const width = display ? 2 : 1
  return cx.elt(display ? 'DisplayMath' : 'InlineMath', from, to, [
    cx.elt('MathMark', from, from + width),
    cx.elt('MathMark', to - width, to)
  ])
}

function closing(text) {
  const last = text.trimEnd().length
  return last >= 2 && text.startsWith('$$', last - 2) && !escaped(text, last - 2) ? last : 0
}

// Lezer gives code spans, fenced blocks and escapes their normal precedence.
// Parse a contiguous display eagerly so an equation line starting with "- "
// or "+ " is not mistaken for a Markdown list. Don't consume later sections,
// tables or code fences if the user has not finished typing the closing $$.
export const mathSyntax = {
  defineNodes: ['MathMark', 'InlineMath', { name: 'DisplayMath', block: true }],
  parseInline: [{
    name: 'InlineMath',
    parse(cx, ch, pos) {
      if (ch !== 36) return -1
      const end = inlineMathEnd(cx.text, pos - cx.offset)
      return end < 0 ? -1 : cx.addElement(formula(cx, pos, cx.offset + end, false))
    }
  }],
  parseBlock: [{
    name: 'DisplayMath',
    after: 'FencedCode',
    endLeaf(cx, line) {
      return cx.depth === 1 && line.text.startsWith('$$', line.pos)
    },
    parse(cx, line) {
      if (cx.depth !== 1 || !line.text.startsWith('$$', line.pos)) return false
      const start = cx.lineStart + line.pos
      let raw = line.text.slice(line.pos)
      let end = closing(raw)
      if (end <= 4) end = 0
      while (!end && raw.length < 8192) {
        const next = cx.peekLine()
        if (!next.trim() || /^\s*(?:#{1,6}\s|~{3,}|\x60{3,}|\|\s*:?-{3,}|\$\$.+\$\$)/.test(next)) break
        if (!cx.nextLine()) break
        const at = closing(next)
        if (at) end = raw.length + 1 + at
        raw += '\n' + next
      }
      const block = end ? formula(cx, start, start + end, true)
        : cx.elt('Paragraph', start, start + raw.length, cx.parser.parseInline(raw, start))
      cx.nextLine()
      cx.addElement(block)
      return true
    }
  }]
}
