import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { anchors, budget, md, models, stem } from '../src/print-core.js'

test('seis modelos têm estilos próprios e papel A4', async () => {
  const css = await readFile(new URL('../src/paper.css.txt', import.meta.url), 'utf8')
  assert.equal(new Set(models.map(([key]) => key)).size, 6)
  for (const [key] of models) assert.ok(css.includes('[data-paper="' + key + '"]'))
  assert.match(css, /@page\s*\{\s*size:A4/)
  assert.equal(stem('Anotações de João.v2.md'), 'Anotações de João.v2')
})

test('a renderização percorre o texto inteiro até a última edição em memória', () => {
  const data = Array.from({ length: 2000 }, (_, i) => 'Anotação ' + i + ' — São Luís.')
  const result = md.render(data.join('\n\n') + '\n\nÚltima edição ainda sem salvar.')
  assert.equal((result.match(/<p>/g) || []).length, 2001)
  assert.match(result, /^<p>Anotação 0 — São Luís\./)
  assert.match(result, /Anotação 1999/)
  assert.ok(result.trim().endsWith('Última edição ainda sem salvar.</p>'))
})

test('preserva fórmulas, tabelas, marcações, tarefas e código literal', () => {
  const result = md.render([
    '# Café', '', '[[Ana|Anotações]] · #projeto · `[[literal]]` · R$ 10,00', '',
    '| Chave | Valor |', '| --- | --- |', '| Área | $x^2$ |', '',
    '$$', '\\frac{1}{3}', '$$', '', '- [x] Feito'
  ].join('\n'))
  for (const text of ['<h1>Café', '>Anotações<', '#projeto', '<code>[[literal]]', 'R$ 10,00',
    '<table>', 'class="katex"', 'class="katex-display"', 'task-list-item-checkbox']) assert.ok(result.includes(text), text)
})

test('nenhuma imagem é carregada no HTML antes de resolver o endereço local', () => {
  const result = md.render('![foto](https://example.org/x.jpg) <img src=x> [[x|<script>]]')
  assert.match(result, /data-picture=/)
  assert.doesNotMatch(result, /<img|<script/i)
})

test('o limite de memória interrompe a exportação sem criar um arquivo parcial', () => {
  const add = budget()
  add('html', 1000)
  assert.throws(() => add('html', 1024 ** 3), /Nenhum arquivo foi gerado/)
})

test('quebras de linha simples aparecem como no editor, sem alterar código e fórmulas', () => {
  assert.match(md.render('linha 1\nlinha 2'), /linha 1<br>\nlinha 2/)
  assert.doesNotMatch(md.render('```\na\nb\n```\n\n$$\nx\n+ y\n$$'), /<br>/)
})

test('os títulos recebem âncoras no padrão do GitHub e sem repetição', () => {
  assert.deepEqual(anchors(['Meu Título', 'Meu Título', 'C# & .NET', ' Seção 1.2: início ', 'Meu Título 1', '!!!']),
    ['meu-título', 'meu-título-1', 'c--net', 'seção-12-início', 'meu-título-1-1', ''])
  const href = /href="#([^"]+)"/.exec(md.render('[ir](#meu-título)'))[1]
  assert.equal(decodeURIComponent(href), anchors(['Meu Título'])[0])
})
