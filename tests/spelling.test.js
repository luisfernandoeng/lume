import test from 'node:test'
import assert from 'node:assert/strict'
import * as modules from 'node:module'
import { readFileSync } from 'node:fs'

// Stand in for esbuild's two text loaders, but run the worker's own handler
// and its bundled Hunspell engine against the complete Brazilian dictionary.
test('o corretor local reconhece flexões e sugere palavras acentuadas', {
  skip: !modules.registerHooks && 'O teste do worker usa Node 22.15 ou posterior.'
}, async t => {
  const hook = modules.registerHooks({
    load(url, context, next) {
      if (!/\/dictionary-pt\/index\.(dic|aff)$/.test(url)) return next(url, context)
      const source = 'export default ' + JSON.stringify(readFileSync(new URL(url), 'utf8'))
      return { format: 'module', source, shortCircuit: true }
    }
  })
  const messages = []
  globalThis.self = { postMessage: data => messages.push(data) }
  t.after(() => { hook.deregister(); delete globalThis.self })
  await import('../src/spell-worker.js')
  const words = ['olá', 'escreveríamos', 'arquivos', 'português', 'portugues', 'nao', 'corretor']
  await self.onmessage({ data: { id: 1, words } })
  assert.deepEqual(messages.shift(), { id: 1, result: ['portugues', 'nao'] })
  await self.onmessage({ data: { id: 2, word: 'portugues' } })
  const answer = messages.shift()
  assert.equal(answer.id, 2)
  assert.equal(answer.result[0], 'português')
  assert.ok(answer.result.length <= 5)
})
