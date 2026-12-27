import test from 'node:test'
import assert from 'node:assert/strict'
import {parser,GFM} from '@lezer/markdown'
import MarkdownIt from 'markdown-it'
import {mathSyntax,renderTex,installInlineMath} from '../src/math.js'

const parse=source=>parser.configure([GFM,mathSyntax]).parse(source).toString()
test('expressões em linha, em bloco e em várias linhas',()=>{
  const tree=parse('A soma $a+b$.\n\n$$c^2$$\n\n$$\n\\frac{1}{2}\n$$')
  assert.match(tree,/InlineMath/)
  assert.equal(tree.match(/DisplayMath/g)?.length,2)
  assert.match(renderTex('\\int_0^1 x^2\\,dx',true),/katex-display/)
  assert.equal(renderTex('\\frac{'),null)
})
test('cifrões em preços, escapes e código continuam como texto',()=>{
  const source='R$ 10 e US$2 ou $3.50. \\$x\\$ '+String.fromCharCode(96)+'$b$'+String.fromCharCode(96)+'\n\n~~~\n$x$\n~~~'
  assert.doesNotMatch(parse(source),/InlineMath|DisplayMath/)
})
test('fórmulas em tabelas respeitam Markdown e dispensam rede',()=>{
  const md=new MarkdownIt({html:false}).use(installInlineMath)
  const html=md.render('| A | B |\n|---|---|\n| $x^2$ | $y^2$ |')
  assert.equal((html.match(/class="katex"/g)||[]).length,2)
  assert.doesNotMatch(html,/<script|<img|<iframe/)
  assert.doesNotMatch(md.render('R$10 e R$20'),/katex/)
})

