import {scanNotes, resolveNote} from './note-parser.js'

const norm=s=>s.normalize('NFC').toLowerCase()
export const titleOf=path=>path.replace(/\.(?:md|markdown|mdown|mkd|txt)$/i,'')
export const basename=path=>titleOf(path.split('/').at(-1))
export const relativeFor=(path,folder)=>{
  if(!path || !folder?.root) return null
  const normalizePath=v=>v.replaceAll('\\','/').replace(/^\/\/\?\//,'').replace(/\/+$/,'')
  const root=normalizePath(folder.root), full=normalizePath(path)
  if(!norm(full).startsWith(norm(root)+'/')) return null
  const relative=full.slice(root.length+1)
  return folder.files.find(f=>norm(f.relative)===norm(relative))?.relative??null
}
export class Notebook {
  constructor(read,updated) {
    this.read=read
    this.updated=updated
    this.version=0
    this.records=new Map()
    this.tagIndex=new Map()
    this.folder=null
    this.current=null
    this.active={links:[],tags:[]}
    this.errors=[]
    this.done=0
    this.byName=new Map()
  }
  get files() { return this.folder?.files || [] }
  get tags() {
    const names=new Map([...this.tagIndex].map(([id,tag])=>[id,tag.name]))
    for(const tag of this.active.tags) names.set(norm(tag),tag)
    return [...names.values()].sort((a,b)=>a.localeCompare(b,'pt-BR'))
  }
  resolve(target,from=this.current) {
    if(!target.trim()) return from ? {relative:from}:null
    const files=/[\\/]/.test(target) ? this.files : this.byName.get(norm(titleOf(target.trim())))||[]
    return resolveNote(target,from,files)
  }
  currentDocument(text,relative,tree=null) {
    this.current=relative
    this.active=scanNotes(text,tree)
  }
  record(path,data) {
    if(!path) return
    const old=this.records.get(path)
    for(const name of old?.tags||[]) {
      const group=this.tagIndex.get(norm(name))
      group?.files.delete(path)
      if(!group?.files.size) this.tagIndex.delete(norm(name))
    }
    this.records.set(path,data)
    for(const name of data.tags) {
      const id=norm(name)
      if(!this.tagIndex.has(id)) this.tagIndex.set(id,{name,files:new Set()})
      this.tagIndex.get(id).files.add(path)
    }
  }
  // Only metadata is kept in memory. The active note overrides the copy
  // on disk for the duration of the edit, even before its first save.
  matching(tag) {
    const id=norm(tag), paths=new Set()
    const match=key=>key===id||key.startsWith(id+'/')
    for(const [key,entry] of this.tagIndex) {
      if(match(key)) for(const file of entry.files) if(file!==this.current) paths.add(file)
    }
    if(this.active.tags.some(t=>match(norm(t)))) paths.add(this.current)
    return [...paths].sort((a,b)=>a===this.current?-1:b===this.current?1:a.localeCompare(b,'pt-BR'))
  }
  connections() {
    const outgoing=[],incoming=[],seen=new Set()
    for(const link of this.active.links) {
      const found=this.resolve(link.target)
      const id=norm(found?.relative||link.target)+'#'+norm(link.heading)
      if(seen.has(id) || (!link.target && !link.heading)) continue
      seen.add(id)
      outgoing.push({link,relative:found?.relative,ambiguous:!!found?.choices})
    }
    if(this.current) {
      for(const [path,data] of this.records) {
        if(path===this.current) continue
        if(data.links.some(link=>link.target && this.resolve(link.target,path)?.relative===this.current)) incoming.push(path)
      }
    }
    return {outgoing,incoming}
  }
  get progress(){return this.done<this.files.length}
  async index(folder) {
    const version=++this.version
    this.cancel?.()
    this.folder=folder
    this.records.clear();this.byName.clear();this.tagIndex.clear()
    this.errors=[];this.done=0
    for(const f of this.files) {
      const id=norm(titleOf(f.name))
      if(!this.byName.has(id)) this.byName.set(id,[])
      this.byName.get(id).push(f)
    }
    this.updated()
    let worker=null, cancel, fallback=false
    this.cancel=()=>{worker?.terminate();cancel?.(null)}
    const parse=text=>{
      if(!text.includes('[[') && !text.includes('#') && !/^\uFEFF?---/.test(text)) return {tags:[],links:[]}
      if(fallback) return scanNotes(text)
      try {
        worker??=new Worker('index-worker.js')
        return new Promise(resolve=>{
          cancel=resolve
          worker.onmessage=e=>resolve(e.data)
          worker.onerror=()=>{worker.terminate();worker=null;fallback=true;resolve(scanNotes(text))}
          worker.postMessage(text)
        })
      } catch {fallback=true;return scanNotes(text)}
    }
    let last=performance.now()
    for(const {relative} of folder.files) {
      if(version!==this.version) return
      try {
        const text=await this.read(relative)
        if(version!==this.version) return
        const metadata=await parse(text)
        if(version!==this.version) return
        if(!metadata) throw new Error('Falha ao ler a marcação')
        if(!this.records.has(relative)) this.record(relative,metadata)
      } catch(error) {
        if(version!==this.version) return
        this.errors.push(relative+' · '+error.message)
      }
      this.done++
      if(performance.now()-last>250) {this.updated();last=performance.now()}
    }
    worker?.terminate()
    this.cancel=null
    this.updated()
  }
}
