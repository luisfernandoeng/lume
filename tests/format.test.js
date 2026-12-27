import test from 'node:test'
import assert from 'node:assert/strict'
import { EditorState, EditorSelection, Transaction } from '@codemirror/state'
import { history, undo, redo, undoDepth } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import { GFM } from '@lezer/markdown'
import { mathSyntax } from '../src/math.js'
import { format, outline } from '../src/format.js'

const language = markdown({ extensions: [GFM, mathSyntax] })
function editor(doc, anchor = 0, head = doc.length, extensions = []) {
  const view = {
    state: EditorState.create({
      doc, selection: { anchor, head }, extensions: [language, history(), ...extensions]
    }),
    dispatch(spec) {
      view.state = spec instanceof Transaction ? spec.state : view.state.update(spec).state
    },
    focus() { view.focused = true },
    get text() { return view.state.doc.toString() },
    get selected() {
      const { from, to } = view.state.selection.main
      return view.state.sliceDoc(from, to)
    }
  }
  return view
}

test('marcas em linha preservam a direção da seleção e os espaços externos', () => {
  for (const [action, delimiter] of [['bold', '**'], ['italic', '*'], ['strike', '~~'], ['code', '`']]) {
    const v = editor('um café agora', 8, 3)
    assert.equal(format(v, action), true)
    assert.equal(v.text, 'um ' + delimiter + 'café' + delimiter + ' agora')
    assert.equal(v.selected, 'café')
    assert.ok(v.focused)
    assert.ok(v.state.selection.main.anchor > v.state.selection.main.head)
    format(v, action)
    assert.equal(v.text, 'um café agora')
    assert.equal(v.selected, 'café')
  }
})

test('a estrutura Markdown distingue ênfase simples, dupla e combinada', () => {
  const v = editor('**trecho**', 2, 8)
  format(v, 'italic')
  assert.equal(v.text, '***trecho***')
  format(v, 'bold')
  assert.equal(v.text, '*trecho*')
  const w = editor('o __texto__ aqui', 6, 6)
  format(w, 'bold')
  assert.equal(w.text, 'o texto aqui')
  assert.equal(w.state.selection.main.head, 4)
})

test('sem seleção, o texto provisório fica pronto para substituição', () => {
  for (const [action, label] of [['h1','Título'], ['h2','Subtítulo'], ['h3','Seção'], ['quote','Citação'],
    ['bold','negrito'], ['task','Tarefa'], ['number','Item'], ['code','código'], ['fence','código'],
    ['image','imagem.png'], ['link','https://'], ['table','Coluna 1']]) {
    const v = editor('')
    format(v, action)
    assert.equal(v.selected, label, action)
  }
})

test('links permitem preencher, trocar e retirar o destino', () => {
  const v = editor('Página')
  format(v, 'link')
  assert.equal(v.text, '[Página](https://)')
  assert.equal(v.selected, 'https://')
  format(v, 'link', 'https://example.org/a (v2)')
  assert.equal(v.text, '[Página](https://example.org/a%20%28v2%29)')
  assert.equal(v.selected, 'Página')
  format(v, 'link')
  assert.equal(v.text, 'Página')
  format(v, 'image', 'fotos\\início 2.png')
  assert.equal(v.text, '![Página](fotos/início%202.png)')
})

test('títulos e parágrafos substituem os prefixos em vez de acumulá-los', () => {
  const v = editor('### Escola ###\n- [x] Clube\n# Casa ##')
  format(v, 'h2')
  assert.equal(v.text, '## Escola\n## Clube\n## Casa')
  format(v, 'paragraph')
  assert.equal(v.text, 'Escola\nClube\nCasa')
  format(v, 'h3')
  format(v, 'h3')
  assert.equal(v.text, 'Escola\nClube\nCasa')
})

test('converter um título Setext não deixa um separador solto', () => {
  const v = editor('Escola\nda vila\n===\n\nOutro texto', 2, 2)
  format(v, 'h2')
  assert.equal(v.text, '## Escola da vila\n\nOutro texto')
  const w = editor('Título\n---')
  format(w, 'paragraph')
  assert.equal(w.text, 'Título')
  assert.equal(w.selected, 'Título')
})

test('listas numeradas excluem a próxima linha se a seleção terminar na coluna zero', () => {
  const doc = '- um\n- dois\n\n- três\ntexto'
  const v = editor(doc, 0, doc.indexOf('texto'))
  format(v, 'number')
  assert.equal(v.text, '1. um\n2. dois\n\n3. três\ntexto')
  format(v, 'bullet')
  assert.equal(v.text, doc)
  format(v, 'bullet')
  assert.equal(v.text, 'um\ndois\n\ntrês\ntexto')
})

test('tarefas mistas mantêm as caixas já marcadas e a citação externa', () => {
  const v = editor('> - [X] um\n> - dois')
  format(v, 'task')
  assert.equal(v.text, '> - [X] um\n> - [ ] dois')
  format(v, 'quote')
  assert.equal(v.text, '- [X] um\n- [ ] dois')
  format(v, 'task')
  assert.equal(v.text, 'um\ndois')
})

test('delimitadores de código podem envolver crases literais', () => {
  const v = editor('a`b')
  format(v, 'code')
  assert.equal(v.text, '``a`b``')
  format(v, 'code')
  assert.equal(v.text, 'a`b')
  const doc = 'linha\n```\nfim'
  const w = editor(doc)
  format(w, 'fence')
  assert.equal(w.text, '````\n' + doc + '\n````')
  assert.equal(w.selected, doc)
  format(w, 'fence')
  assert.equal(w.text, doc)
})

test('a tabela aceita dados tabulados e escapa barras verticais', () => {
  const v = editor('Item\tCor\nA|B\tAzul')
  format(v, 'table')
  assert.equal(v.text, '| Item | Cor |\n| --- | --- |\n| A\\|B | Azul |')
  assert.equal(v.selected, 'Item')
})

test('fórmulas em linha e em bloco selecionam o conteúdo entre os delimitadores', () => {
  const v = editor('')
  format(v, 'math')
  assert.equal(v.text, '$x^2$')
  assert.equal(v.selected, 'x^2')
  format(v, 'math')
  assert.equal(v.text, 'x^2')
  const w = editor('')
  format(w, 'equation')
  assert.equal(w.text, '$$\nE = mc^2\n$$')
  assert.equal(w.selected, 'E = mc^2')
  const z = editor('a + b')
  format(z, 'equation')
  assert.equal(z.text, '$$\na + b\n$$')
  format(z, 'equation')
  assert.equal(z.text, 'a + b')
})

test('a linha horizontal não transforma o parágrafo anterior em título', () => {
  const v = editor('A\nB', 1, 1)
  format(v, 'rule')
  assert.equal(v.text, 'A\n\n---\n\nB')
  assert.deepEqual(outline(v.state), [])
})

test('um único desfazer restaura todas as linhas, a seleção e a direção', () => {
  const original = 'olá\nmundo'
  const v = editor(original, original.length, 0)
  const initial = v.state.selection
  format(v, 'task')
  assert.equal(undoDepth(v.state), 1)
  assert.ok(undo(v))
  assert.equal(v.text, original)
  assert.ok(initial.eq(v.state.selection))
  assert.ok(redo(v))
  assert.equal(v.text, '- [ ] olá\n- [ ] mundo')
})

test('as seleções múltiplas são formatadas na mesma transação', () => {
  const v = editor('um e dois', 0, 0, [EditorState.allowMultipleSelections.of(true)])
  v.dispatch({ selection: EditorSelection.create([EditorSelection.range(0,2), EditorSelection.range(5,9)]) })
  format(v, 'bold')
  assert.equal(v.text, '**um** e **dois**')
  assert.equal(undoDepth(v.state), 1)
})

test('somente leitura e comando desconhecido não alteram o documento', () => {
  const v = editor('teste', 0, 5, [EditorState.readOnly.of(true)])
  assert.equal(format(v, 'bold'), false)
  assert.equal(v.text, 'teste')
  assert.equal(format(editor('teste'), 'outro'), false)
})

test('sumário usa títulos ATX e Setext e ignora código e marcas em linha', () => {
  const doc = [
    ' # Um **título** [aqui](https://exemplo.org) ##', '', '    # Dado', '',
    '~~~md', '## Código', '~~~', '', 'Dois `nomes`', '---', '',
    '> ### Citação ~~riscada~~', '', '###### Último', ''
  ].join('\n')
  const v = editor(doc)
  assert.deepEqual(outline(v.state), [
    {level: 1, text: 'Um título aqui', from: 0},
    {level: 2, text: 'Dois nomes', from: doc.indexOf('Dois')},
    {level: 3, text: 'Citação riscada', from: doc.indexOf('>')},
    {level: 6, text: 'Último', from: doc.indexOf('######')}
  ])
})

test('a ênfase é aplicada em cada bloco e removida ao repetir o comando', () => {
  for (const [action, text, expected] of [
    ['bold', 'um\n\ndois', '**um**\n\n**dois**'],
    ['bold', '- um\n- dois', '- **um**\n- **dois**'],
    ['italic', '1. um\n2. [ ] dois', '1. *um*\n2. [ ] *dois*'],
    ['strike', '> cita\n> mais', '> ~~cita~~\n> ~~mais~~'],
    ['bold', '| a | b |\n| - | - |\n| c | d\\|e |', '| **a** | **b** |\n| - | - |\n| **c** | **d\\|e** |'],
    ['bold', '# T', '# **T**'],
    ['bold', 'um\n```\ncod\n```\ndois', '**um**\n```\ncod\n```\n**dois**'],
    ['bold', 'um\n\n$$\nx\n$$\n\n---\n\ndois', '**um**\n\n$$\nx\n$$\n\n---\n\n**dois**']
  ]) {
    const v = editor(text, 0, text.length)
    assert.equal(format(v, action), true)
    assert.equal(v.text, expected)
    assert.equal(undoDepth(v.state), 1)
    format(v, action)
    assert.equal(v.text, text)
  }
})

test('a ênfase une trechos que já estavam marcados', () => {
  for (const [text, from, to, expected] of [
    ['a **b** c', 0, 9, '**a b c**'], ['**ab** c', 3, 8, '**ab c**'],
    ['x **ab** c', 0, 5, '**x ab** c'], ['um **dois**\n\ntres', 0, 17, '**um dois**\n\n**tres**']
  ]) {
    const v = editor(text, from, to)
    format(v, 'bold')
    assert.equal(v.text, expected)
  }
})

test('o comando de link preserva um vínculo entre notas', () => {
  for (const [text, from, to] of [['[[Nota]]', 4, 4], ['[[Nota]]', 0, 8], ['veja [[Nota#t|x]] e mais', 12, 12], ['veja [[Nota]] e', 0, 15]]) {
    const v = editor(text, from, to)
    assert.equal(format(v, 'link'), false)
    assert.equal(v.text, text)
  }
  const v = editor('veja [[Nota]] e mais', 16, 20)
  assert.equal(format(v, 'link'), true)
  assert.equal(v.text, 'veja [[Nota]] e [mais](https://)')
})
