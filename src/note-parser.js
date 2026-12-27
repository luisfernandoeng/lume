import { GFM, parser } from '@lezer/markdown'
import { mathSyntax } from './math-syntax.js'
import {frontMatter,properties,yamlSyntax} from './frontmatter.js'

const markdown = parser.configure([GFM, mathSyntax, yamlSyntax])
const excluded = new Set(['FrontMatter','FencedCode', 'CodeBlock', 'InlineCode', 'DisplayMath', 'InlineMath',
  'Image', 'URL', 'Autolink', 'LinkReference', 'HTMLBlock', 'HTMLTag', 'Comment', 'CommentBlock', 'Escape', 'HeaderMark'])
const boundary = /[\p{L}\p{M}\p{N}_#@/=&%:+?.-]/u
const key = s => s.normalize('NFC').toLowerCase()
const stem = name => name.replace(/\.(?:md|markdown|mdown|mkd|txt)$/i, '')
const basename = path => path.slice(path.lastIndexOf('/') + 1)
const parent = path => path.slice(0, path.lastIndexOf('/') + 1)
const slash = path => path.replaceAll('\\', '/')

function parseLink(raw) {
  const [address, caption = ''] = raw.split(/\\?\|/, 2)
  const hash = address.indexOf('#')
  const target = (hash < 0 ? address : address.slice(0, hash)).trim()
  const heading = hash < 0 ? '' : address.slice(hash + 1).trim()
  if ((!target && !heading) || /[:<>"]/.test(target) || target.startsWith('//')) return null
  return { target, alias: caption.trim(), heading }
}

// Both the vault index and the editor use these exact offsets. A bare [name]
// inside double brackets looks like a shortcut Link to the Markdown parser.
function tokens(text, start, tree) {
  const blocked = []
  tree.iterate({ from: start, to: start + text.length, enter(node) {
    const { name, from, to } = node
    if (name === 'Link' && text[from - start - 1] === '[' && text[to - start] === ']') return
    // Tables escape the bar between a note and its alias.
    if (name === 'Escape' && text[from - start + 1] === '|') return
    if (name === 'Link' || excluded.has(name)) {
      blocked.push({ from, to })
      return false
    }
  } })
  const result = []
  let i = 0
  const pattern = /\[\[([^\[\]\r\n]*)(?:\]\]|(?=\r?$))|#([\p{L}\p{M}\p{N}_-]+(?:\/[\p{L}\p{M}\p{N}_-]+)*)/gmu
  for (const m of text.matchAll(pattern)) {
    const from = start + m.index, to = from + m[0].length
    while (blocked[i]?.to <= from) i++
    if (blocked[i]?.from < to) continue
    if (m[1] != null) {
      if (!m[0].endsWith(']]') || text[m.index + m[0].length] === '(') continue
      const link = parseLink(m[1])
      if (link) result.push({ from, to, link })
    } else {
      const tag = m[2]
      if (boundary.test(text[m.index - 1] || '') || !/\p{L}/u.test(tag)) continue
      result.push({ from, to, tag: tag.normalize('NFC') })
    }
  }
  return result
}

export function scanNotes(text,tree=null) {
  const tags = new Map(), links = []
  const meta=frontMatter(text)
  if(meta) for(const tag of properties(meta.source).tags) tags.set(key(tag),tag)
  if (text.includes('[[') || /#[\p{L}\p{N}_-]/u.test(text)) {
    for (const { tag, link } of tokens(text, 0, tree || markdown.parse(text))) {
      if (link) links.push(link)
      else if (!tags.has(key(tag))) tags.set(key(tag), tag)
    }
  }
  return { tags: [...tags.values()], links }
}

function collapse(path) {
  const parts = []
  for (const segment of path.split('/')) {
    if (!segment || segment === '.') continue
    if (segment !== '..') parts.push(segment)
    else if (!parts.length) return null
    else parts.pop()
  }
  return parts.join('/')
}

// Return only paths that the user already authorized via the folder picker.
// Bare names prefer the current folder; an explicit path starts at the root
// unless it begins with ./ or ../. Never choose between two equal matches.
export function resolveNote(target, currentRelative, files) {
  const path = slash(target.trim())
  const current = slash(currentRelative || '')
  if (!path) return current ? { relative: currentRelative } : null
  if (path.includes(':') || path.startsWith('//') || path.endsWith('/')) return null
  const directory = parent(current)
  const bare = !path.includes('/')
  const wanted = collapse((/^\.\.?\//.test(path) ? directory : '') + path)
  if (!wanted) return null
  const needle = key(wanted), extension = stem(wanted) !== wanted
  function matches(name) { return key(extension ? name : stem(name)) === needle }
  let hits = files.filter(f => matches(bare ? f.name : slash(f.relative)))
  if (bare && current && hits.length > 1) {
    const local = hits.filter(f => key(parent(slash(f.relative))) === key(directory))
    if (local.length) hits = local
  }
  if (!hits.length) return null
  return hits.length === 1 ? { relative: hits[0].relative } : { choices: hits.map(f => f.relative) }
}

export { tokens, excluded, boundary, key, stem, parent, slash }
