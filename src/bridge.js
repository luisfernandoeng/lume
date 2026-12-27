const bridge = globalThis.chrome?.webview
const pending = new Map()
let nextId = 1

export function listenClosing(callback) {
  bridge?.addEventListener('message', ({data}) => {
    if (data.event === 'closing') return callback()
    const action = pending.get(data.id)
    if (!action) return
    pending.delete(data.id)
    if (data.ok) action.resolve(data.value)
    else action.reject(Object.assign(new Error(data.error),{retry:data.retry===true}))
  })
}

export function notify(op, payload={}) {
  bridge?.postMessage({op, ...payload})
}

export function request(op, payload={}) {
  if (!bridge) return Promise.reject(new Error('Abra o Lume pelo executável do Windows.'))
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, {resolve, reject})
    try { bridge.postMessage({...payload,op,id}) }
    catch(error) { pending.delete(id); reject(error) }
  })
}

export function setting(key, fallback) {
  try { return localStorage.getItem('lume.'+key) ?? fallback }
  catch { return fallback }
}

export function remember(key, value) {
  try { localStorage.setItem('lume.'+key, String(value)) }
  catch { /* Preferências não impedem a edição. */ }
}

export function imageResolver() {
  const cache = new Map()
  return async src => {
    if (/^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,/i.test(src)) return src
    if (!src || /^(?:[A-Za-z][A-Za-z0-9+.-]*:|[\\/])/.test(src)) return null
    if (!cache.has(src)) {
      if (cache.size >= 12) cache.delete(cache.keys().next().value)
      cache.set(src, request('image',{src}).catch(() => null))
    }
    return cache.get(src)
  }
}
