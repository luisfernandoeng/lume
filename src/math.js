import katex from 'katex'

import { inlineMathEnd } from './math-syntax.js'
export { inlineMathEnd, mathSyntax } from './math-syntax.js'

// Cache only bounded, successful output. Malformed or exceptionally long
// input falls back to its original Markdown instead of hiding the expression.
const cache = new Map()
export function renderTex(source, displayMode = false) {
  const expr = source.trim()
  if (!expr || expr.length > 8192) return null
  const key = (displayMode ? 'D' : 'I') + expr
  if (cache.has(key)) return cache.get(key)
  try {
    const html = katex.renderToString(expr, {
      displayMode, trust: false, throwOnError: true, strict: 'ignore',
      maxExpand: 500, maxSize: 16
    })
    if (html.length < 64000) {
      if (cache.size >= 80) cache.delete(cache.keys().next().value)
      cache.set(key, html)
    }
    return html
  } catch {
    return null
  }
}

// Tables are rich Markdown widgets and use the same inline grammar.
export function installInlineMath(md) {
  md.inline.ruler.before('escape', 'inline_math', (state, silent) => {
    const end = inlineMathEnd(state.src, state.pos)
    if (end < 0 || end > state.posMax) return false
    if (!silent) {
      const token = state.push('inline_math', 'span', 0)
      token.content = state.src.slice(state.pos + 1, end - 1)
    }
    state.pos = end
    return true
  })
  md.renderer.rules.inline_math = (tokens, i) =>
    renderTex(tokens[i].content) || md.utils.escapeHtml('$' + tokens[i].content + '$')
}
