import {$,icon,button,element} from './controls.js'
import {noteTree} from './note-tree.js'
import './sidebar.css'

let root, previous, expanded=new Set()
export function renderFiles(folder,current,run) {
  const list=$('#filelist')
  const search=$('#filter')
  const changed=root!==folder?.root
  if(changed) {
    expanded.clear()
    root=folder?.root
    search.value=''
  }
  const reveal=changed || previous!==current
  previous=current
  $('.rail-search').hidden=$('.folder-heading').hidden=!folder
  const content=document.createDocumentFragment()
  if(!folder) {
    const empty=element('div',null,'rail-empty')
    const open=button('folder','Abrir pasta','FolderOpen')
    open.className='outline'
    empty.append(icon('Folder'),element('strong','Suas notas'),element('p','Escolha a pasta onde ficam seus arquivos Markdown.'),open)
    list.replaceChildren(empty)
    return
  }
  $('#folderName').textContent=folder.name
  $('#folderSwitch').title=folder.root+' · Trocar de pasta (Ctrl+Shift+O)'
  const query=search.value.trim()
  const tree=noteTree(folder.files,query)
  function append(node,container) {
    for(const sub of node.folders) {
      const group=element('details')
      const heading=element('summary')
      heading.title=sub.path
      heading.append(icon('ChevronDown'),icon('Folder'),element('span',sub.name))
      const children=element('div',null,'branch')
      const fill=()=>{
        if(!children.childElementCount) append(sub,children)
      }
      group.append(heading,children)
      if(query || expanded.has(sub.path) || (reveal && current?.startsWith(sub.path))) {
        group.open=true
        if(!query) expanded.add(sub.path)
        fill()
      }
      group.ontoggle=()=>{
        if(!group.isConnected) return
        if(group.open) fill()
        if(!query) {
          if(group.open) expanded.add(sub.path)
          else expanded.delete(sub.path)
        }
      }
      container.append(group)
    }
    for(const file of node.files) {
      const item=element('button')
      item.title=file.relative
      item.setAttribute('aria-label',file.relative)
      item.append(icon('FileText'),element('span',file.name.replace(/\.md$/i,'')||file.name))
      if(file.relative===current) item.setAttribute('aria-current','page')
      item.onclick=()=>run('openRelative',file.relative)
      container.append(item)
    }
  }
  append(tree,content)
  if(!content.childElementCount) {
    const msg=element('div',null,'rail-empty')
    msg.append(icon(query?'Search':'FileText'),element('strong',query?'Nenhum resultado':'Pasta sem notas'))
    if(query) {
      const clear=element('button','Limpar filtro','outline')
      clear.onclick=()=>{search.value='';renderFiles(folder,current,run);search.focus()}
      msg.append(clear)
    } else msg.append(element('p','Crie uma nota com Ctrl+N e salve nesta pasta.'))
    content.append(msg)
  }
  if(folder.truncated) content.append(element('p','A lista chegou ao limite de arquivos.','hint'))
  list.replaceChildren(content)
  if(reveal || query) list.scrollTop=0
  if(reveal) list.querySelector('[aria-current]')?.scrollIntoView({block:'nearest'})
}

export function connectTabs(run) {
  const tabs=[...document.querySelectorAll('#tabs button')]
  $('#tabs').onkeydown=e=>{
    const i=tabs.indexOf(e.target)
    if(i<0) return
    const index={Home:0,End:tabs.length-1,ArrowLeft:(i+tabs.length-1)%tabs.length,ArrowRight:(i+1)%tabs.length}[e.key]
    if(index===undefined) return
    e.preventDefault()
    tabs[index].focus()
    run(tabs[index].dataset.act)
  }
}
