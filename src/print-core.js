import MarkdownIt from 'markdown-it'
import tasks from 'markdown-it-task-lists'
import { katex } from '@mdit/plugin-katex'
import { installInlineMath } from './math.js'

export const models = [
  ['classico', 'Clássico'], ['relatorio', 'Relatório'], ['livro', 'Livro'],
  ['tecnico', 'Técnico'], ['caderno', 'Caderno'], ['revista', 'Revista']
]

const docExt = /\.(?:md|markdown|mdown|mkd|txt)$/i
export const stem = file => file.replace(docExt, '') || file
export const md = new MarkdownIt({ html: false, linkify: false, breaks: true }).use(tasks)
  .use(katex, { trust: false, throwOnError: false, maxExpand: 500, maxSize: 12,
    delimiters: 'dollars', logger: () => 'ignore' })
md.inline.ruler.disable('math_inline_dollar')
md.use(installInlineMath)
export const escape = md.utils.escapeHtml

md.inline.ruler.before('link', 'lume_wiki', (state, silent) => {
  if (!state.src.startsWith('[[', state.pos)) return false
  const end = state.src.indexOf(']]', state.pos + 2)
  if (end < 0 || end + 2 > state.posMax) return false
  const raw = state.src.slice(state.pos + 2, end)
  if (/[\n[\]]/.test(raw) || !raw.trim()) return false
  if (!silent) {
    const token = state.push('lume_wiki', '', 0)
    const bar = raw.indexOf('|')
    token.meta = (bar < 0 ? raw : raw.slice(0, bar)).trim()
    token.content = (bar < 0 ? '' : raw.slice(bar + 1).trim()) || token.meta
  }
  state.pos = end + 2
  return true
})

md.renderer.rules.lume_wiki = (tokens, i) =>
  '<span class="paper-wiki">' + escape(tokens[i].content) + '</span>'
// Markdown images never become <img> elements until a local raster has been
// resolved. This prevents network requests even while parsing the preview.
md.renderer.rules.image = (tokens, i) => {
  const token = tokens[i]
  return '<span data-picture="' + escape(token.attrGet('src') || '') + '">' +
    escape(token.content || 'Imagem') + '</span>'
}
md.renderer.rules.link_open = (tokens, i, options, _, renderer) => {
  const token = tokens[i], href = token.attrGet('href') || ''
  if (!/^(?:https?:\/\/|mailto:|#)/i.test(href)) {
    token.attrSet('href', '#')
  }
  token.attrSet('rel', 'noreferrer noopener')
  return renderer.renderToken(tokens, i, options)
}

// Heading ids follow GitHub, the usual convention for [text](#title).
export function anchors(titles) {
  const used = new Set()
  return titles.map(title => {
    const base = title.normalize('NFC').trim().toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '').replace(/\s/g, '-')
    let id = base
    for (let n = 1; used.has(id); n++) id = base + '-' + n
    used.add(id)
    return id
  })
}

// Bound both source data and rendered expansion. A failed budget stops the
// entire export. Silently shortening a note or dropping an image is unsafe.
export function budget() {
  const max = { html: 96 * 1024 ** 2, pixels: 110e6, elements: 350000 }
  const used = { html: 0, pixels: 0, elements: 0 }
  return (resource, amount) => {
    used[resource] += amount
    if (used[resource] > max[resource]) {
      throw new Error('O documento excede a memória reservada para a exportação. Reduza o tamanho das imagens ou do documento. Nenhum arquivo foi gerado.')
    }
  }
}
