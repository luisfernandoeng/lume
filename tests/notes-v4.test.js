import test from 'node:test'
import assert from 'node:assert/strict'
import {parser,GFM} from '@lezer/markdown'
import {frontMatter,omitted,properties,yamlSyntax} from '../src/frontmatter.js'
import {scanNotes} from '../src/note-parser.js'
import {noteTree} from '../src/note-tree.js'
import {webAddress} from '../src/external.js'

const md=parser.configure([GFM,yamlSyntax])
test('o YAML fica fora dos títulos, da sintaxe Markdown e dos links da nota',()=>{
  const header='---\r\ntitle: "[[Só metadados]]"\r\ntags:\r\n  - café\r\n  - trabalho/novas\r\n# comentário\r\n---\r\n'
  const body='# Minha nota\r\nTexto com #ação e [[Dia]]'
  const note=header+body
  assert.equal(note.slice(frontMatter(note).body),body)
  assert.equal(md.parse(note).topNode.firstChild.name,'FrontMatter')
  assert.equal(md.parse(note).topNode.firstChild.nextSibling.name,'ATXHeading1')
  assert.deepEqual(scanNotes(note).tags,['café','trabalho/novas','ação'])
  assert.deepEqual(scanNotes(note).links.map(item=>item.target),['Dia'])
})
test('propriedades aceitam tags em sequência, texto e encerramento com reticências',()=>{
  assert.deepEqual(scanNotes('---\ntags: [água, "#ar", "Terra"]\n...\n#Água').tags,['água','ar','Terra'])
  assert.deepEqual(scanNotes('---\ntag: sol, mar\n---').tags,['sol','mar'])
  assert.equal(properties('tags: [incompleto').invalid,true)
  assert.equal(frontMatter('---\ntitle: sem fim'),null)
  assert.equal(frontMatter('Capítulo\n---\nTexto\n---'),null)
  assert.equal(frontMatter('---\nTexto\n---'),null)
  assert.ok(md.parse('---\n\n## Outra seção').toString().includes('HorizontalRule'))
})
test('links externos aceitam só endereços HTTP e HTTPS sem credenciais',()=>{
  assert.equal(webAddress('HTTPS://EXAMPLE.ORG/a?q=São#com'),'https://example.org/a?q=S%C3%A3o#com')
  assert.equal(webAddress('<http://example.org>'),'http://example.org/')
  for(const url of ['file:///C:/a','javascript:alert(1)','//example.org','cmd:foo','https://user@host/','https:///x','https://b\r\na','https://b/ --test']) assert.equal(webAddress(url),null)
})
test('a busca por pasta e nome tolera acentos e conserva o caminho real',()=>{
  const rows=['Dia 10.md','Dia 2.md','Física/Notas/Medição.md','Matemática/Medição.md'].map(relative=>({relative,name:relative.split('/').at(-1)}))
  const found=noteTree(rows,'medicao fisica')
  assert.deepEqual(found.folders.map(f=>f.name),['Física'])
  assert.equal(found.folders[0].folders[0].files[0].relative,rows[2].relative)
  assert.deepEqual(noteTree(rows).files.map(f=>f.name),['Dia 2.md','Dia 10.md'])
})
test('uma régua seguida de linha em branco não esconde o texto da nota',()=>{
  for(const eol of ['\n','\r\n']) {
    const note=['---','','Obs: um','','dois','','---','','fim'].join(eol)
    assert.equal(frontMatter(note),null)
    assert.equal(omitted(note),null)
    assert.notEqual(md.parse(note).topNode.firstChild.name,'FrontMatter')
  }
})
test('a exportação só separa propriedades válidas',()=>{
  for(const note of ['---\nTexto: x\n\nmais texto\n---\nfim','---\n# Título\n---\nfim','---\n# Título\ntexto\n---\nfim']) assert.equal(omitted(note),null)
  assert.equal(omitted('---\ntitle: x\n\ntags: [a]\n---\nfim').source,'title: x\n\ntags: [a]\n')
  assert.ok(omitted('---\n---\nfim'))
})
