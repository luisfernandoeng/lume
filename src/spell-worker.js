// Hunspell expands the dictionary lazily. Loading and suggesting stay off the
// typing thread, and the executable contains both the engine and VERO's data.
import hunspell from 'hunspell-asm/dist/cjs/index.js'
import aff from '../node_modules/dictionary-pt/index.aff'
import dic from '../node_modules/dictionary-pt/index.dic'

async function load() {
  const factory = await hunspell.loadModule()
  const encoder = new TextEncoder()
  const flags = factory.mountBuffer(encoder.encode(aff), 'pt_BR.aff')
  const words = factory.mountBuffer(encoder.encode(dic), 'pt_BR.dic')
  const checker = factory.create(flags, words)
  factory.unmount(flags)
  factory.unmount(words)
  return checker
}

const ready = load()
const cache = new Map()
self.onmessage = async ({ data: { id, words, word } }) => {
  try {
    const checker = await ready
    let result
    if (words) {
      result = words.filter(w => {
        if (cache.size >= 8192) cache.clear()
        if (!cache.has(w)) cache.set(w, checker.spell(w))
        return !cache.get(w)
      })
    } else {
      result = checker.suggest(word).slice(0, 5)
    }
    self.postMessage({ id, result })
  } catch (err) {
    self.postMessage({ id, error: String(err) })
  }
}
