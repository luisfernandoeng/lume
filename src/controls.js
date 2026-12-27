import {createElement,PanelLeftOpen,PanelLeftClose, Folder,FolderOpen, Plus, Moon, Sun, Keyboard, ChevronDown, CircleHelp,History,
  Type, Bold, Italic, Link, ListChecks, Ellipsis, Search, Save, Share, Scan, CodeXml, FileText, TextQuote,
  Heading1, Heading2, Heading3, List, ListOrdered, Image, Table, Strikethrough, Code, SquareCode, Minus,
  Undo2, Redo2, BookOpen, FilePlus, SaveAll, FileDown, ZoomIn, ZoomOut, RotateCcw, Pilcrow, Check,
  SpellCheck, Sigma, Radical, Info, Waypoints, Hash, RefreshCw, X, ArrowUpRight, CornerDownRight, Network,Minimize} from 'lucide'

export const $ = s => document.querySelector(s)
const icons = {PanelLeftOpen,PanelLeftClose,Folder,FolderOpen,Plus,Moon,Sun,Keyboard,ChevronDown,CircleHelp,History,Type,Bold,Italic,
  Link,ListChecks,Ellipsis,Search,Save,Share,Scan,CodeXml,FileText,TextQuote,Heading1,Heading2,Heading3,
  List,ListOrdered,Image,Table,Strikethrough,Code,SquareCode,Minus,Undo2,Redo2,BookOpen,FilePlus,SaveAll,
  FileDown,ZoomIn,ZoomOut,RotateCcw,Pilcrow,Check,SpellCheck,Sigma,Radical,Info,Waypoints,Hash,RefreshCw,X,ArrowUpRight,CornerDownRight,Network,Minimize}
export function icon(name) {
  return createElement(icons[name],{'aria-hidden':'true',width:17,height:17,'stroke-width':1.75})
}
export function element(type, text, className) {
  const el = document.createElement(type)
  if(text) el.textContent = text
  if(className) el.className = className
  return el
}
export function button(action, label, symbol) {
  const el=element('button',label)
  el.dataset.act=action
  if (symbol) el.prepend(icon(symbol))
  return el
}

const style = [
  ['paragraph','Parágrafo','Pilcrow','Ctrl+0'], ['h1','Título 1','Heading1','Ctrl+1'],
  ['h2','Título 2','Heading2','Ctrl+2'], ['h3','Título 3','Heading3','Ctrl+3'],
  null, ['quote','Citação','TextQuote'], ['bullet','Lista simples','List'],
  ['number','Lista numerada','ListOrdered'], ['task','Lista de tarefas','ListChecks']
]
const basic = [
  ['bold','Negrito','Bold','Ctrl+B'], ['italic','Itálico','Italic','Ctrl+I'], ['link','Link','Link','Ctrl+K']
]
const more = [
  ['wiki','Vincular nota','Waypoints','[['],['tag','Inserir tag','Hash','#'],null,
  ['strike','Tachado','Strikethrough'],['code','Código em linha','Code'],
  ['fence','Bloco de código','SquareCode'], null,
  ['image','Imagem local','Image'], ['table','Tabela','Table'], ['rule','Linha horizontal','Minus'],
  null, ['math','Fórmula em linha','Radical','Ctrl+M'], ['equation','Equação em bloco','Sigma','Ctrl+Shift+M'],
  null, ['undo','Desfazer','Undo2','Ctrl+Z'],['redo','Refazer','Redo2','Ctrl+Y']
]
const menus = {
  file:[
    ['new','Novo documento','FilePlus','Ctrl+N'], ['open','Abrir arquivo…','FileText','Ctrl+O'],
    ['folder','Abrir pasta…','FolderOpen','Ctrl+Shift+O'], null,
    ['save','Salvar','Save','Ctrl+S'], ['saveAs','Salvar como…','SaveAll','Ctrl+Shift+S'],
    ['history','Histórico de versões…','History'],
    null, ['zoomIn','Aumentar texto','ZoomIn','Ctrl++'], ['zoomOut','Diminuir texto','ZoomOut','Ctrl+−'],
    ['reset','Tamanho original','RotateCcw','Ctrl+Alt+0'], null,
    ['showConnections','Conexões e tags','Waypoints','Ctrl+Shift+K'],
    ['theme','Escolher tema','Sun'],null,['welcome','Guia rápido','CircleHelp'],['guide','Primeiras notas','BookOpen'], ['help','Atalhos de teclado','Keyboard','F1'],
    ['about','Sobre o Lume','Info']
  ],
  export:[['pdf','Exportar PDF…','FileDown','Ctrl+P'], ['html','Exportar HTML…','CodeXml']],
  style, more, context:[...basic,null,...style,null,...more]
}
const popup=$('#popup')
let anchor
export function hideMenu(restore=false) {
  if(popup.hidden) return
  popup.hidden=true
  anchor?.setAttribute('aria-expanded','false')
  if(restore) anchor?.focus()
  anchor=null
}
function showMenu(parent, type, x, y) {
  const toggle=anchor && anchor===parent
  hideMenu()
  if(toggle) return
  anchor=parent
  anchor?.setAttribute('aria-expanded','true')
  let entries=menus[type]
  if (type==='more') {
    const combined=matchMedia('(max-width: 740px)').matches
    entries=combined ? menus.context : [...style.slice(5,8),null,...more]
  }
  popup.replaceChildren()
  for(const entry of entries) {
    if(!entry) {popup.append(element('hr'));continue}
    const [id,label,symbol,key]=entry
    const item=button(id,label,symbol)
    item.setAttribute('role','menuitem')
    if(key) item.append(element('kbd',key))
    popup.append(item)
  }
  popup.hidden=false
  const box=parent?.getBoundingClientRect()
  popup.style.left=Math.min(innerWidth-popup.offsetWidth-8, x ?? box.left)+'px'
  popup.style.top=Math.min(innerHeight-popup.offsetHeight-8, y ?? box.bottom+6)+'px'
  popup.scrollTop=0
  popup.querySelector('button')?.focus({preventScroll:true})
}

export function connectControls(run, handleSpelling) {
  document.querySelectorAll('[data-icon]').forEach(el=>{
    el.prepend(icon(el.dataset.icon))
    if(el.title && !el.hasAttribute('aria-label')) el.setAttribute('aria-label',el.title)
  })
  document.querySelectorAll('button[data-menu]').forEach(el=>{
    el.setAttribute('aria-haspopup','menu')
    el.setAttribute('aria-expanded','false')
  })
  document.addEventListener('pointerdown',e=>{
    if (!e.target.closest('#popup,[data-menu]')) hideMenu()
  })
  document.addEventListener('click',e=>{
    const btn=e.target.closest('button')
    if(!btn) return
    if(btn.dataset.menu) showMenu(btn,btn.dataset.menu)
    if(btn.dataset.act) {
      hideMenu()
      run(btn.dataset.act)
    }
  })
  $('#editor').addEventListener('contextmenu',e=>{
    if(!e.target.closest('.cm-content')) return
    if(handleSpelling(e)) {e.preventDefault();hideMenu();return}
    e.preventDefault()
    showMenu(null,'context',e.clientX,e.clientY)
  })
  window.addEventListener('resize',()=>hideMenu())
  window.addEventListener('blur',()=>hideMenu())
  document.addEventListener('keydown',e=>{
    if(popup.hidden) return
    if(e.key==='Escape'||e.key==='Tab') { hideMenu(true);e.preventDefault();return }
    if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key)) return
    e.preventDefault()
    const items=Array.from(popup.querySelectorAll('button')), n=items.length
    let index=items.indexOf(document.activeElement)+(e.key==='ArrowDown'?1:-1)
    if(e.key==='Home') index=0
    if(e.key==='End') index=n-1
    items[(index+n)%n].focus()
  })
}

let timer
export function toast(message,duration=3000) {
  clearTimeout(timer)
  const box=$('#toast')
  box.textContent=message
  box.hidden=false
  timer=setTimeout(()=>box.hidden=true,duration)
}
export function dialog(title,details,buttons=[['ok','Entendi','primary']]) {
  const d=$('#dialog')
  if (d.open) return Promise.resolve('cancel')
  $('#dialogTitle').textContent=title
  $('#details').replaceChildren(details)
  const group=$('#answers')
  group.replaceChildren()
  for(const [value,label,kind] of buttons) {
    const btn=element('button',label,kind)
    btn.value=value
    btn.formNoValidate=value==='cancel'
    group.append(btn)
  }
  d.returnValue='cancel'
  return new Promise(resolve=>{
    d.addEventListener('close',()=>resolve(d.returnValue),{once:true})
    d.showModal()
    group.lastChild.focus()
  })
}
export function shortcuts() {
  const list=element('dl')
  for(const [key,label] of [
    ['Ctrl+N / Ctrl+O','Novo / abrir'],['Ctrl+S / Ctrl+Shift+S','Salvar / salvar como'],
    ['Ctrl+Shift+O','Abrir pasta'],['Ctrl+F','Localizar e substituir'],['Ctrl+B / Ctrl+I','Negrito / itálico'],
    ['Ctrl+K','Inserir link'], ['Ctrl+0 a Ctrl+3','Parágrafo ou título'],
    ['Ctrl+M','Fórmula em linha'],['Ctrl+Shift+M','Equação em bloco'],
    ['[[ / #','Vincular nota / inserir tag'],['Ctrl+Espaço','Sugerir notas e tags'],
    ['Alt+clique','Editar link, tag ou tabela'],['Ctrl+Shift+K','Conexões e tags'],['Ctrl+Shift+F','Mostrar formatação'],
    ['Ctrl+Z / Ctrl+Y','Desfazer / refazer'], ['Ctrl+/','Alternar código Markdown'],
    ['F8','Modo de foco'],['Ctrl+Shift+L','Alternar barra lateral'],
    ['Ctrl++ / Ctrl+−','Tamanho do texto'],['Ctrl+P','Exportar em PDF']
  ]) list.append(element('dt',label),element('dd',key))
  return dialog('Atalhos de teclado',list,[['done','Fechar','primary']])
}
