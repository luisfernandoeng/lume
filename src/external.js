export function webAddress(value) {
  if(typeof value!=='string') return null
  const raw=value.trim().replace(/^<(.+)>$/,'$1').replace(/\\([()])/g,'$1')
  if(!/^https?:\/\/[^/\\\s]/i.test(raw) || /[\u0000-\u0020\\"<>]/.test(raw)) return null
  try {
    const url=new URL(raw)
    if(!url.hostname || url.username || url.password || url.href.length>8192) return null
    return url.href
  } catch { return null }
}
