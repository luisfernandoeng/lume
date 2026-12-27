const names=new Intl.Collator('pt-BR',{numeric:true,sensitivity:'base'})
const simplify=s=>s.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('pt-BR')

function branch(name='',path='') {
  return {name,path,folders:new Map(),files:[]}
}
// Preserve the relative path supplied by the native file picker. Filtering
// only changes the visible tree, never the path used for reading a document.
export function noteTree(entries,query='') {
  const terms=simplify(query).split(/\s+/).filter(Boolean)
  const root=branch()
  for(const file of entries) {
    if(terms.length) {
      const path=simplify(file.relative)
      if(!terms.every(term=>path.includes(term))) continue
    }
    let node=root
    const parts=file.relative.split('/')
    for(const name of parts.slice(0,-1)) {
      if(!node.folders.has(name)) node.folders.set(name,branch(name,node.path+name+'/'))
      node=node.folders.get(name)
    }
    node.files.push(file)
  }
  const compare=(a,b)=>names.compare(a.name,b.name)
  const order=node=>({
    name:node.name,path:node.path,
    folders:[...node.folders.values()].sort(compare).map(order),
    files:node.files.sort(compare)
  })
  return order(root)
}
