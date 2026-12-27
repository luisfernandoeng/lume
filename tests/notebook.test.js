import test from 'node:test'
import assert from 'node:assert/strict'
import {Notebook,relativeFor} from '../src/notebook.js'
import {scanNotes} from '../src/note-parser.js'
const data={
  'Introdução.md':'# A\n\n#física [[Tempo]] [[Cálculo]]',
  'Tempo.md':'#medida [[Introdução|Origem]]',
  'Parte A/Cálculo.md':'#física/unidades [[Introdução#A]]',
  'Parte B/Cálculo.md':'#física/unidades #física/tempo',
  'Outra.md':'Sem tags'
}
const folder={root:'D:\\Estudos',name:'Estudos',files:Object.keys(data).map(relative=>({name:relative.split('/').at(-1),relative}))}
function make() {return new Notebook(async path=>data[path],()=>{})}
test('links nos dois sentidos, âncora, alias, caminhos ambíguos e tags hierárquicas',async()=>{
  const book=make()
  await book.index(folder)
  book.currentDocument(data['Introdução.md'],'Introdução.md')
  const {incoming,outgoing}=book.connections()
  assert.deepEqual(incoming,['Tempo.md','Parte A/Cálculo.md'])
  assert.equal(outgoing[0].relative,'Tempo.md')
  assert.equal(outgoing[1].ambiguous,true)
  assert.equal(book.matching('FÍSICA').length,3)
  assert.equal(book.matching('física/unidades').length,2)
  assert.equal(book.matching('medida').length,1)
})
test('a edição atual prevalece sobre a cópia em disco e descartar não altera o índice',async()=>{
  const book=make()
  await book.index(folder)
  book.currentDocument('#novo','Tempo.md')
  assert.deepEqual(book.matching('novo'),['Tempo.md'])
  assert.deepEqual(book.matching('medida'),[])
  book.currentDocument(data['Introdução.md'],'Introdução.md')
  assert.deepEqual(book.matching('novo'),[])
  assert.deepEqual(book.matching('medida'),['Tempo.md'])
  book.record('Tempo.md',scanNotes('#novo'))
  assert.deepEqual(book.matching('medida'),[])
  assert.deepEqual(book.matching('novo'),['Tempo.md'])
})
test('apenas arquivos da pasta escolhida, incluindo nomes acentuados, são associados',()=>{
  assert.equal(relativeFor('d:\\estudos\\Parte A\\Cálculo.md',folder),'Parte A/Cálculo.md')
  assert.equal(relativeFor('d:\\estudos2\\Tempo.md',folder),null)
  assert.equal(relativeFor('D:\\Estudos\\Ausente.md',folder),null)
  assert.equal(relativeFor('D:\\Estudos\\Outra.md',folder),'Outra.md')
})
test('mudar de pasta cancela o índice anterior sem misturar dados',async()=>{
  let release
  const book=new Notebook(()=>new Promise(resolve=>{release=resolve}),()=>{})
  const first=book.index(folder)
  await book.index({files:[],root:'D:/dois'})
  release('#anterior')
  await first
  assert.deepEqual(book.tags,[])
  assert.equal(book.done,0)
})
test('um erro de leitura é sinalizado e o índice continua',async()=>{
  const book=new Notebook(async path=>{if(path==='Introdução.md')throw Error('sem acesso');return data[path]},()=>{})
  await book.index(folder)
  assert.equal(book.errors.length,1)
  assert.equal(book.done,folder.files.length)
  assert.deepEqual(book.matching('medida'),['Tempo.md'])
})
