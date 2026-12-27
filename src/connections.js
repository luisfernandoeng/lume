import {element,button,$,icon,dialog} from './controls.js'
import {basename,titleOf} from './notebook.js'
import {startCompletion} from '@codemirror/autocomplete'
import {isolateHistory} from '@codemirror/commands'
import './connections.css'

export function insertToken(view,isTag) {
  const {state}=view, range=state.selection.main
  const selected=state.sliceDoc(range.from,range.to)
  if(/[\r\n]/.test(selected)) return false
  const text=isTag ? selected.trim().replace(/^#/,'').replace(/\s+/g,'-') : selected.trim()
  const pre=state.sliceDoc(Math.max(0,range.from-1),range.from)
  const space=isTag && pre && !/\s/.test(pre)?' ':''
  const value=isTag?space+'#'+text:'[['+text+']]'
  const end=range.from+value.length
  view.dispatch({
    changes:{from:range.from,to:range.to,insert:value},selection:{anchor:!isTag&&!text?end-2:end},
    annotations:isolateHistory.of('full'),userEvent:'input.note',scrollIntoView:true
  })
  view.focus()
  if(!text) startCompletion(view)
  return true
}

function row(label,symbol,go,hint) {
  const b=element('button',null,'related')
  b.append(icon(symbol),element('span',label))
  b.title=hint||label
  b.onclick=go
  return b
}
const sections=new Map()
function section(label,count,expanded=true) {
  const s=element('details',null,'relation-group')
  const h=element('summary')
  h.append(icon('ChevronDown'),element('span',label))
  if(count!==undefined) h.append(element('small',String(count)))
  s.append(h)
  s.open=sections.get(label)??expanded
  s.ontoggle=()=>{if(s.isConnected) sections.set(label,s.open)}
  return s
}
function chip(tag,go,count) {
  const b=element('button','#'+tag,'chip')
  if(count!==undefined) b.append(element('small',String(count)))
  b.title='#'+tag
  b.onclick=go
  return b
}

export function renderPanel(book,filename,tag,run) {
  const panel=$('#connections'), parts=[]
  const tools=element('div',null,'net-actions')
  const linkBtn=button('wiki','Link','Link')
  linkBtn.title='Vincular outra nota com [['
  const tagBtn=button('tag','Tag','Hash')
  tagBtn.title='Inserir uma tag com #'
  tools.append(linkBtn,tagBtn)
  parts.push(tools)
  if(!book.folder) {
    const box=element('div',null,'need-folder')
    box.append(element('p','Abra uma pasta para ver as notas que citam esta página.','hint'),button('folder','Abrir pasta','FolderOpen'))
    parts.push(box)
  } else {
    const state=element('div',null,'indexed')
    const info=book.progress ? 'Lendo '+book.done+' de '+book.files.length : book.folder.name
    const refresh=button('refresh',null,'RefreshCw')
    refresh.title='Atualizar o índice da pasta'
    refresh.setAttribute('aria-label',refresh.title)
    state.append(icon('FolderOpen'),element('span',info),refresh)
    state.title=book.folder.root
    parts.push(state)
    if(book.errors.length||book.folder.truncated) {
      const details=element('details',null,'index-error')
      details.append(element('summary',book.errors.length?'Falha ao ler '+book.errors.length+' arquivo(s)':'Índice parcial'))
      if(book.folder.truncated) details.append(element('p','A lista da pasta atingiu o limite de leitura.'))
      for(const error of book.errors) details.append(element('p',error))
      parts.push(details)
    }
  }
  if(tag) {
    const current=element('div',null,'selected-tag')
    const reset=button('clearTag',null,'X')
    reset.title='Remover filtro'
    reset.setAttribute('aria-label',reset.title)
    current.append(element('strong','#'+tag),reset)
    const paths=book.matching(tag), group=section('Notas com esta tag',paths.length)
    for(const path of paths) {
      const b=row(path?basename(path):titleOf(filename),'FileText',
        ()=>run(path===book.current?'locateTag':'openRelative',path===book.current?tag:path),path||filename)
      if(book.current===path) b.setAttribute('aria-current','page')
      group.append(b)
    }
    if(!paths.length) group.append(element('p','Nenhuma nota com esta tag.','hint'))
    parts.push(current,group)
  } else {
    const tags=section('Tags desta nota',book.active.tags.length)
    const list=element('div',null,'chips')
    for(const key of book.active.tags) list.append(chip(key,()=>run('filterTag',key)))
    if(!list.children.length) list.append(element('p','Escreva #assunto para criar uma tag.','hint'))
    tags.append(list)
    parts.push(tags)
    const {outgoing,incoming}=book.connections()
    const to=section('Links desta nota',outgoing.length)
    for(const {link,relative,ambiguous} of outgoing) {
      const label=link.alias||[link.target,link.heading].filter(Boolean).join(' › ')
      const unresolved=!relative && link.target && !ambiguous
      const button=row(label,unresolved?'FilePlus':'ArrowUpRight',()=>run('follow',link),
        relative|| (ambiguous?'Escolher nota':(link.target?'Vincular a '+link.target:link.heading)))
      if(unresolved) button.classList.add('missing')
      to.append(button)
    }
    if(!outgoing.length) to.append(element('p','Digite [[ para vincular outra nota.','hint'))
    parts.push(to)
    if(book.folder) {
      const from=section('Citam esta nota',incoming.length)
      for(const path of incoming) from.append(row(basename(path),'CornerDownRight',()=>run('openRelative',path),path))
      if(!incoming.length) from.append(element('p',book.current?'Nenhuma referência encontrada.':'Salve a nota na pasta para receber referências.','hint'))
      parts.push(from)
      if(outgoing.length || incoming.length) {
        const map=button('graph','Mapa','Network')
        map.className='graph-open'
        map.title='Mapa de conexões'
        map.setAttribute('aria-label',map.title)
        tools.append(map)
      }
    }
  }
  if(book.folder && book.tags.length) {
    const keys=new Map()
    for(const key of book.tags) {
      const levels=key.split('/')
      for(let i=0;i<levels.length;i++) {
        const name=levels.slice(0,i+1).join('/')
        if(!keys.has(name.toLowerCase())) keys.set(name.toLowerCase(),name)
      }
    }
    const all=section('Tags da pasta',keys.size,false)
    const cloud=element('div',null,'chips')
    const counts=new Map()
    for(const [id,group] of book.tagIndex) {
      const segments=id.split('/')
      for(let i=0;i<segments.length;i++) {
        const key=segments.slice(0,i+1).join('/')
        if(!counts.has(key)) counts.set(key,new Set())
        for(const path of group.files) if(path!==book.current) counts.get(key).add(path)
      }
    }
    for(const key of keys.values()) {
      const norm=key.toLowerCase()
      const total=(counts.get(norm)?.size||0)+Number(book.active.tags.some(t=>t.toLowerCase()===norm||t.toLowerCase().startsWith(norm+'/')))
      if(total) cloud.append(chip(key,()=>run('filterTag',key),total))
    }
    all.append(cloud)
    parts.push(all)
  }
  const saved=panel.scrollTop
  const items=()=>[...panel.querySelectorAll('summary,button')]
  const index=panel.contains(document.activeElement)?items().indexOf(document.activeElement):-1
  panel.replaceChildren(...parts)
  if(index>=0) items()[index]?.focus({preventScroll:true})
  panel.scrollTop=saved
}

// The two columns distinguish backlinks from the notes cited by the current page.
export async function showGraph(book,name) {
  const {outgoing,incoming}=book.connections()
  const frame=element('div',null,'note-map')
  const choices=[]
  function side(label,nodes,reverse) {
    const list=element('div',null,'map-list')
    list.append(element('h3',label+' · '+nodes.length))
    for(const item of nodes) {
      const b=element('button')
      b.type='submit'
      b.value='item'+choices.length
      b.title=item.path
      b.append(icon(reverse?'CornerDownRight':'ArrowUpRight'),element('span',item.label))
      list.append(b)
      choices.push(item)
    }
    if(!nodes.length) list.append(element('p','Sem notas','hint'))
    return list
  }
  const focus=element('div',null,'map-hub')
  focus.append(icon('FileText'),element('strong',titleOf(name)))
  const tags=element('small',book.active.tags.map(t=>'#'+t).join('  '))
  focus.append(tags)
  frame.append(side('Apontam para cá',incoming.map(path=>({label:basename(path),path})),true),focus,
    side('Links desta nota',outgoing.map(({link,relative})=>({link,path:relative||link.target,label:link.alias||link.target||link.heading})),false))
  const choice=await dialog('Mapa de conexões',frame,[['cancel','Fechar','outline']])
  return choice.startsWith('item')?choices[Number(choice.slice(4))]:null
}

