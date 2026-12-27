import DOMPurify from 'dompurify'
import paper from './paper.css.txt'
import mathCSS from 'paper-katex'
import { request } from './bridge.js'
import { anchors, budget, escape, md, stem } from './print-core.js'
import { choosePrint } from './print-panel.js'

const style = document.createElement('style')
style.textContent = paper + mathCSS
document.head.append(style)

function node(tag, cls, text) {
  const el = document.createElement(tag)
  if (cls) el.className = cls
  if (text) el.textContent = text
  return el
}

const raster = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,/i
async function addPictures(section, resolve, account, signal) {
  let missing = 0
  for (const span of section.querySelectorAll('[data-picture]')) {
    signal.throwIfAborted()
    const src = span.dataset.picture
    let data
    if (raster.test(src)) data = src
    else if (src && !/^(?:[A-Za-z][A-Za-z0-9+.-]*:|[\\/])/.test(src)) {
      try { data = await resolve(src) } catch { /* Show the caption and warn in the dialog. */ }
    }
    signal.throwIfAborted()
    if (data && raster.test(data)) {
      account('html', data.length)
      const img = new Image()
      img.alt = span.textContent
      img.src = data
      const ok = await img.decode().then(() => true, () => false)
      if (ok) {
        account('pixels', img.naturalHeight * img.naturalWidth)
        span.replaceWith(img)
        continue
      }
    }
    span.replaceWith(node('span', 'paper-missing', '[' + span.textContent + ']'))
    missing++
  }
  return missing
}

// Always render the complete Markdown snapshot, including unsaved edits.
// The virtualized editor DOM only contains the currently visible lines.
async function renderBook(text, resolveImage, signal) {
  const book = node('article', 'prose')
  const section = node('section', 'paper-note')
  const account = budget()
  const markup = md.render(text)
  account('html', new TextEncoder().encode(markup).length)
  section.append(DOMPurify.sanitize(markup, {
    RETURN_DOM_FRAGMENT: true, USE_PROFILES: { html: true, mathMl: true, svg: true },
    FORBID_TAGS: ['img', 'style', 'form', 'image', 'use', 'foreignObject']
  }))
  account('elements', section.getElementsByTagName('*').length)
  const missing = await addPictures(section, resolveImage, account, signal)
  book.append(section)
  return { book, missing }
}
function htmlFile(name, book) {
  // Only the standalone file gets ids. Inside the app, a title such as
  // "Editor" would clash with the interface's own elements.
  const titles = [...book.querySelectorAll('h1,h2,h3,h4,h5,h6')]
  anchors(titles.map(el => el.textContent)).forEach((id, i) => { if (id) titles[i].id = id })
  return '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; font-src data:; style-src \'unsafe-inline\'; base-uri \'none\'">' +
    '<title>' + escape(stem(name)) + '</title><style>' + paper +
    (book.querySelector('.katex') ? mathCSS : '') +
    '@media screen {body{margin:0 auto;padding:5vw min(6vw,70px);max-width:770px}' +
    '}' +
    '@media print {html,body{margin:0;padding:0}}</style></head><body>' +
    book.outerHTML + '</body></html>'
}

export async function exportDocument(kind, name, text, resolveImage) {
  const input = { kind, name, text, resolveImage }
  const choice = await choosePrint(input, renderBook)
  if (!choice) return { success: false, missing: 0 }
  const { book, missing, filename } = choice
  let success
  if (kind === 'pdf') {
    const article = document.querySelector('#printout')
    article.dataset.paper = book.dataset.paper
    article.replaceChildren(...book.childNodes)
    try {
      await document.fonts.ready
      success = await request('pdf', { name: filename })
    } finally {
      article.replaceChildren()
      delete article.dataset.paper
    }
  } else {
    const html = htmlFile(filename, book)
    success = await request('exportHtml', { name: filename, html })
  }
  return { success: !!success, missing: success ? missing : 0 }
}
