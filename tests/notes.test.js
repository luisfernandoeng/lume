import test from 'node:test'
import assert from 'node:assert/strict'
import { EditorState } from '@codemirror/state'
import { CompletionContext } from '@codemirror/autocomplete'
import { markdown } from '@codemirror/lang-markdown'
import { GFM } from '@lezer/markdown'
import { mathSyntax } from '../src/math-syntax.js'
import { resolveNote, scanNotes, noteCompletions } from '../src/notes.js'
import { scanNotes as scanWorker } from '../src/note-parser.js'

const empty = { tags: [], links: [] }
const link = (target, alias = '', heading = '') => ({ target, alias, heading })
const files = ['Entrada.md', 'Geral/Café.md', 'Geral/Projeto.md', 'Diário/Projeto.md', 'Pasta/Notas.txt',
  'Pasta/Notas.md', 'Pasta/Sub/Teoria.markdown', 'Relatório 2.mdown', 'Arquivo.mkd']
  .map(relative => ({ relative, name: relative.split('/').at(-1) }))

test('o índice e o editor usam o mesmo parser de referências e tags', () => {
  assert.equal(scanWorker, scanNotes)
  const text = '[[Nota um]] [[Nota um | leia aqui ]] [[ subpasta/Nota dois#Seção 3|resumo ]] [[#Veja também]]'
  assert.deepEqual(scanNotes(text), { tags: [], links: [
    link('Nota um'), link('Nota um', 'leia aqui'), link('subpasta/Nota dois', 'resumo', 'Seção 3'),
    link('', '', 'Veja também')
  ] })
})

test('tags com acentos, hífen, sublinhado e hierarquia preservam a primeira grafia', () => {
  const text = '#Revisão #revisão #REVISA\u0303O (#ano-2) #a/b/ação, #sala_40. **#Ética** #2027 #3D'
  assert.deepEqual(scanNotes(text).tags, ['Revisão', 'ano-2', 'a/b/ação', 'sala_40', 'Ética', '3D'])
})

test('ignora os marcadores dos títulos, sem perder referências inseridas no corpo do título', () => {
  const text = '### Caderno #estudo [[Planejamento]] ###\r\n\r\n## Título\r\n\r\n#outra'
  assert.deepEqual(scanNotes(text), { tags: ['estudo', 'outra'], links: [link('Planejamento')] })
})

test('escapes, código, fórmulas, imagens, comentários e URLs ficam fora do índice', () => {
  const text = [
    '\\#literal \\[[invisível]] #123 ##inválida', '',
    '    #exemplo [[Referência]]', '', '`[[x]] #abc`', '', '~~~js', '#ignorar [[código]]', '~~~',
    '', '$x + #f [[equação]]$', '', '$$', '#math [[display]]', '$$', '',
    '<!-- [[privado]] #anotação -->', '', '<div title="#oi">[[conteúdo]]</div>', '',
    '![[imagem]] ![#sinal](imagem.png) [#rótulo](https://a.b/#fragmento)', '',
    'https://exemplo.com/#site www.exemplo.org/#oculto <https://url.com/#abc> texto#meio',
    '', '[[#]] [[]] [[sem fim', '', '[[https://site.exemplo]]'
  ].join('\n')
  assert.deepEqual(scanNotes(text), empty)
})

test('os links consecutivos e repetidos mantêm a ordem e separam âncora de tag', () => {
  const text = '[[A]][[B#Topo|Texto #apenas-um-apelido]] [[A]] #visível'
  assert.deepEqual(scanNotes(text), { tags: ['visível'], links: [link('A'),
    link('B', 'Texto #apenas-um-apelido', 'Topo'), link('A')] })
})

test('nome com ou sem extensão funciona com letras maiúsculas e Unicode normalizado', () => {
  assert.deepEqual(resolveNote('cafe\u0301', 'Entrada.md', files), {relative: 'Geral/Café.md'})
  assert.deepEqual(resolveNote('GERAL\\CAFÉ.MD', null, files), {relative: 'Geral/Café.md'})
  assert.deepEqual(resolveNote('Relatório 2', null, files), {relative: 'Relatório 2.mdown'})
  assert.deepEqual(resolveNote('Arquivo', null, files), {relative: 'Arquivo.mkd'})
  assert.deepEqual(resolveNote('Notas.txt', null, files), {relative: 'Pasta/Notas.txt'})
})

test('referências ambíguas priorizam a pasta atual ou apresentam as opções', () => {
  assert.deepEqual(resolveNote('Projeto', 'Geral/Café.md', files), {relative: 'Geral/Projeto.md'})
  assert.deepEqual(resolveNote('Projeto', 'Entrada.md', files), {choices: ['Geral/Projeto.md','Diário/Projeto.md']})
  assert.deepEqual(resolveNote('Notas', 'Pasta/Página.md', files), {choices: ['Pasta/Notas.txt','Pasta/Notas.md']})
})

test('caminhos relativos permanecem na pasta autorizada, sem resolver destinos externos', () => {
  assert.deepEqual(resolveNote('./Sub/Teoria', 'Pasta/Notas.md', files), {relative:'Pasta/Sub/Teoria.markdown'})
  assert.deepEqual(resolveNote('../Entrada', 'Pasta/Notas.md', files), {relative:'Entrada.md'})
  assert.deepEqual(resolveNote('/Entrada', 'Pasta/Notas.md', files), {relative:'Entrada.md'})
  assert.deepEqual(resolveNote('', 'Entrada.md', files), {relative:'Entrada.md'})
  for (const target of ['../../Entrada', 'D:/Entrada', '//outro/Entrada', 'ausente', 'OutraPasta/Projeto']) {
    assert.equal(resolveNote(target, 'Geral/Projeto.md', files), null)
  }
})

const language = markdown({ extensions: [GFM, mathSyntax] })
function complete(doc, anchor = doc.length, explicit = false) {
  const state = EditorState.create({ doc, selection: { anchor }, extensions: [language] })
  const ctx = new CompletionContext(state, anchor, explicit)
  const result = noteCompletions(ctx, {
    files: () => files, current: () => 'Entrada.md', tags: () => ['ação/aqui', 'projeto', 'área']
  })
  if (!result) return null
  return result.options.map(option => {
    let output
    option.apply({ state, dispatch(spec) { output = state.update(spec).state.doc.toString() } },
      option, result.from, anchor)
    return output
  })
}

test('sugestões de nota preservam âncora e apelido e não repetem os colchetes', () => {
  assert.deepEqual(complete('Leia [[cafe'), ['Leia [[Café]]'])
  assert.deepEqual(complete('[[ca#Início|Texto]]', 4), ['[[Café#Início|Texto]]'])
  assert.deepEqual(complete('[[ca]]', 4), ['[[Café]]'])
  assert.deepEqual(complete('[[proj'), ['[[Geral/Projeto.md]]','[[Diário/Projeto.md]]'])
  for (const output of complete('[[notas')) {
    const [link] = scanNotes(output).links
    assert.ok(resolveNote(link.target, 'Entrada.md', files).relative)
  }
})

test('sugestões de tags aceitam busca sem acento e completam no meio do nome', () => {
  assert.deepEqual(complete('Ideia #aca'), ['Ideia #ação/aqui'])
  assert.deepEqual(complete('#arxyz',3), ['#área'])
  assert.equal(complete('comum'), null)
  const explicit = complete('', 0, true)
  assert.ok(explicit.includes('[[Café]]') && explicit.includes('#projeto'))
  assert.ok(!explicit.includes('[[Entrada]]'))
})

test('o preenchimento não se ativa dentro de código, fórmulas, escapes ou URLs', () => {
  for (const [doc, anchor] of [['~~~\n[[Ca\n~~~',8], ['`#aca`',5], ['$x+#aca$',7],
      ['\\#aca',5], ['\\[[ca',5], ['https://x.org/#aca',18], ['[[Nome#aca',10]]) {
    assert.equal(complete(doc, anchor), null, doc)
  }
})

test('um vínculo com apelido é reconhecido dentro e fora de tabelas', () => {
  const text = '| a |\n| - |\n| [[Nota\\|apelido]] [[Dia#manhã\\|x]] |\n\n[[B|c]] \\[[N]] \\#não'
  assert.deepEqual(scanNotes(text), { tags: [], links: [
    { target: 'Nota', alias: 'apelido', heading: '' }, { target: 'Dia', alias: 'x', heading: 'manhã' },
    { target: 'B', alias: 'c', heading: '' }] })
})
