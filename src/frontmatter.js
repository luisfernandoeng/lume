import {parseDocument,isMap,isScalar,isSeq} from 'yaml'

// Offsets always refer to the original input, including Windows line endings.
// Only inspect a bounded prefix when the document starts with a YAML fence.
export const matterLimit=262144
export function frontMatter(text) {
  const opening=/^\uFEFF?---[ \t]*\r?\n/.exec(text)
  if(!opening) return null
  const start=opening[0].length
  const inner=text.slice(start,matterLimit)
  // A rule followed by a blank line is ordinary text, as in Pandoc.
  if(/^[ \t]*\r?\n/.test(inner)) return null
  const close=/^(?:---|\.\.\.)[ \t]*(?=\r?$)/m.exec(inner)
  if(!close) return null
  const source=inner.slice(0,close.index)
  if(source.trim() && !/^[^#\s].*:/m.test(source) && !/^[ \t]*[#{]/m.test(source)) return null
  const end=start+close.index+close[0].length
  return {source,start,end,body:end+(text.startsWith('\r\n',end)?2:text[end]==='\n'?1:0)}
}

// Read only literal scalar and sequence values. Do not resolve aliases,
// evaluate YAML tags, or serialize the user's data back into Markdown.
export function properties(source) {
  const tags=new Set()
  const invalid={invalid:true,count:0,tags:[]}
  try {
    const doc=parseDocument(source,{schema:'failsafe',logLevel:'silent',prettyErrors:false})
    if(doc.errors.length || (doc.contents && !isMap(doc.contents))) return invalid
    for(const pair of doc.contents?.items||[]) {
      if(!isScalar(pair.key) || !/^tags?$/i.test(pair.key.value)) continue
      for(const item of isSeq(pair.value)?pair.value.items:[pair.value]) {
        if(!isScalar(item) || typeof item.value!=='string') continue
        for(const label of item.value.split(/[,\s]+/)) {
          const tag=label.replace(/^#/,'').normalize('NFC')
          if(/^[\p{L}\p{M}\p{N}_-]+(?:\/[\p{L}\p{M}\p{N}_-]+)*$/u.test(tag)) tags.add(tag)
        }
      }
    }
    return {invalid:false,count:doc.contents?.items.length||0,tags:[...tags]}
  } catch {return invalid}
}

// The export may only leave out real properties, never the text of the note.
export function omitted(text) {
  const meta=frontMatter(text)
  if(!meta) return null
  const {invalid,count}=properties(meta.source)
  return invalid || (!count && meta.source.trim()) ? null : meta
}

export const yamlSyntax={
  defineNodes:[{name:'FrontMatter',block:true}],
  parseBlock:[{
    name:'FrontMatter',before:'HorizontalRule',
    parse(cx,line) {
      if(cx.lineStart!==0 || cx.depth!==1 || !/^\uFEFF?---\s*$/.test(line.text)) return false
      const input=cx.input
      const meta=frontMatter(input.read(0,Math.min(input.length,matterLimit)))
      if(!meta) return false
      while(cx.lineStart+line.text.length<meta.end && cx.nextLine()) {}
      cx.nextLine()
      cx.addElement(cx.elt('FrontMatter',0,meta.end))
      return true
    }
  }]
}
