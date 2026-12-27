import {EditorState, Compartment} from '@codemirror/state'
import {EditorView, keymap, placeholder, lineNumbers, highlightActiveLine} from '@codemirror/view'
import {history, isolateHistory, defaultKeymap, historyKeymap, indentWithTab, undo, redo, selectAll} from '@codemirror/commands'
import {search, openSearchPanel, searchKeymap} from '@codemirror/search'
import {syntaxTree, syntaxTreeAvailable, syntaxHighlighting, HighlightStyle} from '@codemirror/language'
import {tags} from '@lezer/highlight'
import {livePreview, focusMode, markdownSupport, commitCell, hasPendingCell} from './live.js'
import {tableDialog,mathDialog} from './insert.js'
import {format, outline} from './format.js'
import {spelling, spellMenu} from './spelling.js'
import {request, notify, listenClosing, imageResolver, setting, remember} from './bridge.js'
import {Autosave,resumePosition} from './autosave.js'
import {connectControls, $, icon, element, hideMenu, dialog, toast, shortcuts} from './controls.js'
import {exportDocument} from './export.js'
import guide from './primeiras-notas.md'
import './app.css'
import {pickTheme,names as themes,isDark} from './themes.js'
import {Notebook,relativeFor} from './notebook.js'
import {tokens} from './note-parser.js'
import {noteExtension,scanNotes} from './notes.js'
import {showGraph,insertToken,renderPanel} from './connections.js'
import './notes.css'
import './writing.css'
import {renderFiles,connectTabs} from './sidebar.js'
import {welcome} from './welcome.js'
import {webAddress} from './external.js'
import {frontMatter,properties} from './frontmatter.js'
import {chooseRevision} from './history.js'

const root=document.documentElement, narrow=matchMedia('(max-width: 940px)')
let theme=setting('theme','light'), zoom=Number(setting('zoom','18'))
let spell=setting('spell','true')==='true', side=setting('showPanel','false')==='true' && !narrow.matches
let toolsVisible=setting('showTools','false')==='true'
let source=false, focus=false, activeTab='files', folder=null, currentRelative=null
let chromeColors, chromeTheme
let view, file, saved, resolveImage, dirty=false, busy=false, isGuide=false
// saveError is the visible message. savePaused stops autosave after a definitive failure.
let session=false, saveError='', savePaused=false, closePending=false, closing=false, cursorTimer, leaving
const autosave=new Autosave(writeChanges,reportFailure)
const transitions=new Set(['new','open','openRelative','guide','close','save','saveAs','follow','graph','history'])
let headers=[], outlineTimer, countTimer, lastActive
let tagFilter=null
const book=new Notebook(relative=>request('read',{relative}),refreshConnections)
const noteTools=new Compartment()
function noteMode() {
  return noteExtension({
    files:()=>book.files,tags:()=>book.tags,current:()=>currentRelative,source:()=>source,
    open:link=>run('follow',link),tag:tag=>run('filterTag',tag)
  })
}
const visual=new Compartment(), focused=new Compartment(), checker=new Compartment()
const reading={name:'Primeiras notas.md',text:guide}
const blank={name:'Sem título.md',text:''}
const language=EditorState.phrases.of({
  'Find':'Localizar', 'Replace':'Substituir por', 'next':'Próxima', 'previous':'Anterior', 'all':'Todas',
  'match case':'Maiúsculas', 'regexp':'Expressão regular','by word':'Palavra inteira',
  'replace':'Substituir','replace all':'Substituir tudo','close':'Fechar',
  'Go to line':'Ir para a linha','go':'Ir','current match':'Ocorrência atual','on line':'na linha'
})
const markdownColors=HighlightStyle.define([
  {tag:tags.heading, color:'var(--accent)', fontWeight:'bold'},
  {tag:tags.strong, fontWeight:'bold'}, {tag:tags.emphasis,fontStyle:'italic'},
  {tag:tags.strikethrough, textDecoration:'line-through'},
  {tag:[tags.url,tags.link], color:'var(--accent)', textDecoration:'underline'},
  {tag:[tags.meta,tags.comment,tags.quote,tags.processingInstruction], color:'var(--muted)'},
  {tag:[tags.monospace,tags.string], color:'var(--literal)'}
])

function appearance() {
  if(!Object.hasOwn(themes,theme)) theme='light'
  if(!Number.isFinite(zoom)) zoom=18
  zoom=Math.max(13,Math.min(29,zoom))
  root.dataset.theme=theme
  if(chromeTheme!==theme) {
    const style=getComputedStyle(root)
    const color=key=>style.getPropertyValue(key).trim().replace(/^#(.)(.)(.)$/,'#$1$1$2$2$3$3')
    chromeColors={caption:color('--paper'),captionText:color('--heading'),border:color('--line')}
    chromeTheme=theme
  }
  root.style.setProperty('--size',zoom+'px')
  const themeBtn=$('[data-act=theme]')
  themeBtn.replaceChildren(icon(isDark(theme)?'Moon':'Sun'),themes[theme])
  themeBtn.title='Escolher tema'
  $('#shell').classList.toggle('collapsed',!side||focus)
  $('#panelOpen').setAttribute('aria-expanded',String(side&&!focus))
  $('#shell').classList.toggle('focused',focus)
  $('#shell').classList.toggle('with-tools',toolsVisible)
  $('#showTools').setAttribute('aria-pressed',String(toolsVisible))
  $('#shade').hidden=!narrow.matches||!side||focus
  $('#editor').classList.toggle('source',source)
  for(const [name,on] of Object.entries({source,focus,spell})) {
    $('[data-act='+name+']')?.setAttribute('aria-pressed',String(on))
  }
  view?.requestMeasure()
  if(view) status()
}

function status() {
  dirty=hasPendingCell()||!view.state.doc.eq(saved)
  if(!dirty) clearFailure()
  const draft=!file.path && !isGuide && view.state.doc.length>0
  const detail=saveError || (dirty?'Alterações pendentes':draft?'Rascunho local · Ctrl+S para escolher um arquivo':file.path?'Salvamento automático ativo':'')
  const title=(dirty?'• ':'')+file.name+' — Lume'
  $('#filename span').textContent=draft?'Rascunho':!file.path && !isGuide?'Sem título':file.name
  $('#filename').title=[file.path||file.name,detail,'Menu do documento'].filter(Boolean).join(' · ')
  $('#dot').hidden=!dirty
  $('#saveIssue').hidden=!saveError
  $('#saveIssue').title=saveError
  document.title=title
  notify('status',{title,dirty,dark:isDark(theme),...chromeColors})
}

function updatePosition() {
  const state=view.state, head=state.selection.main.head, line=state.doc.lineAt(head)
  $('#position').textContent='Ln '+line.number+'   Col '+(head-line.from+1)
  const marks=new Set()
  for(let node=syntaxTree(state).resolve(head,head===line.from?1:-1);node;node=node.parent) marks.add(node.name)
  for(const [id,name] of Object.entries({bold:'StrongEmphasis',italic:'Emphasis',link:'Link',task:'Task'})) {
    $('#tools [data-act='+id+']').setAttribute('aria-pressed',String(marks.has(name)))
  }
  const index=headers.findLastIndex(h=>h.from<=head)
  if(index!==lastActive) {
    $('#outline [aria-current]')?.removeAttribute('aria-current')
    const next=$('#outline').children[index]
    if(next) {
      next.setAttribute('aria-current','location')
      if(activeTab==='outline' && side && !focus) {
        const list=$('#outline'), box=next.getBoundingClientRect(), area=list.getBoundingClientRect()
        if(box.top<area.top || box.bottom>area.bottom) next.scrollIntoView({block:'nearest'})
      }
    }
    lastActive=index
  }
}

function updateCount() {
  const doc=view.state.doc
  const text=doc.toString()
  let count=0
  const words=/[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu
  while(words.exec(text)) count++
  $('#words').textContent=count.toLocaleString('pt-BR')+(count===1?' palavra':' palavras')
  $('#words').title=doc.length.toLocaleString('pt-BR')+' caracteres · '+doc.lines.toLocaleString('pt-BR')+' linhas · '+Math.ceil(count/200)+' min de leitura'
  $('#time').textContent=Math.ceil(count/200)+' min de leitura'
}

function updateOutline() {
  const entries=outline(view.state)
  const list=$('#outline')
  if(list.children.length && entries.length===headers.length &&
    entries.every((h,i)=>h.level===headers[i].level && h.text===headers[i].text)) {
    headers=entries;updatePosition();return
  }
  headers=entries
  list.replaceChildren()
  if(!entries.length) {
    const empty=element('div',null,'rail-empty')
    empty.append(icon('List'),element('strong','Sumário da nota'),element('p','Digite # e um espaço antes de um título para vê-lo aqui.'))
    list.append(empty)
  }
  const startLevel=entries.reduce((n,h)=>Math.min(n,h.level),6)
  entries.forEach((h,i)=>{
    const item=element('button')
    item.style.setProperty('--level',h.level-startLevel)
    item.title=h.text
    item.className=h.level===startLevel?'top':''
    item.append(element('span',h.text))
    item.onclick=()=>{
      const pos=headers[i].from
      if(pos>view.state.doc.length) return
      const anchor=view.state.doc.lineAt(pos).to
      view.dispatch({selection:{anchor},effects:EditorView.scrollIntoView(anchor,{y:'start',yMargin:30})})
      if(narrow.matches){side=false;appearance()}
      view.focus()
    }
    list.append(item)
  })
  lastActive=null
  updatePosition()
}

function files() { renderFiles(folder,currentRelative,run) }
function selectTab(tab) {
  activeTab=tab
  if(folder) remember('lastPanel',tab)
  for(const name of ['files','outline','connections']) {
    const active=name===tab, control=$('#nav-'+name)
    $('#'+name).hidden=!active
    control.setAttribute('aria-selected',String(active))
    control.tabIndex=active?0:-1
  }
  if(tab==='files') files()
  if(tab==='connections') {syncActive();refreshConnections()}
}
function refreshConnections(){
  if(view && activeTab==='connections') renderPanel(book,file.name,tagFilter,run)
}
function syncActive(){
  const state=view.state
  book.currentDocument(state.doc.toString(),currentRelative,
    syntaxTreeAvailable(state,state.doc.length)?syntaxTree(state):null)
}
function display() {
  return source?[lineNumbers(),highlightActiveLine(),syntaxHighlighting(markdownColors)] : livePreview(resolveImage)
}
function changed(u) {
  if(!view || u.view!==view) return
  if(u.docChanged) {
    clearTimeout(cursorTimer)
    if(isGuide) {
      isGuide=false
      file={name:blank.name}
      saved=EditorState.create().doc
    }
    if(!dirty || view.state.doc.length===saved.length) status()
    if(!savePaused) autosave.schedule()
    clearTimeout(countTimer)
    countTimer=setTimeout(()=>{updateCount();syncActive();refreshConnections()},320)
  } else if(u.selectionSet && session && !isGuide) {
    clearTimeout(cursorTimer)
    cursorTimer=setTimeout(()=>{
      if(!dirty && !busy && !closing && (file.path || view.state.doc.length<1000000)) void rememberSession()
    },1000)
  }
  if(u.docChanged || syntaxTree(u.startState)!==syntaxTree(u.state)) {
    clearTimeout(outlineTimer)
    outlineTimer=setTimeout(updateOutline,160)
  }
  if(u.selectionSet||u.docChanged) updatePosition()
}

function load(doc,relative=null,cursor=0) {
  autosave.cancel()
  clearTimeout(cursorTimer)
  leaving=null
  clearFailure()
  clearTimeout(outlineTimer);clearTimeout(countTimer)
  file={name:doc.name,path:doc.path}
  currentRelative=relative??relativeFor(file.path,folder)
  book.currentDocument(doc.text,currentRelative)
  if(currentRelative) book.record(currentRelative,book.active)
  isGuide=doc===reading
  const meta=!cursor && frontMatter(doc.text)
  if(meta && meta.body<doc.text.length) cursor=doc.text.slice(0,meta.body).replace(/\r\n/g,'\n').length
  resolveImage=imageResolver()
  const state=EditorState.create({
    doc:doc.text,
    selection:{anchor:isGuide?guide.indexOf('\n')+1:cursor?resumePosition(cursor,doc.text.replace(/\r\n/g,'\n').length):0},
    extensions:[
      history(),markdownSupport,language,search({top:true}),EditorView.lineWrapping,
      // Preserve the DOM selection during a modal. Only freeze document edits
      // while its final snapshot is being saved or the file is being replaced.
      EditorState.changeFilter.of(()=>!leaving),
      placeholder('Comece a escrever…'),
      EditorView.contentAttributes.of({'aria-label':'Documento Markdown',spellcheck:'false',lang:'pt-BR'}),
      EditorState.tabSize.of(4),
      keymap.of([...searchKeymap,...historyKeymap,...defaultKeymap,indentWithTab]),
      visual.of(display()),focused.of(focus?focusMode:[]),checker.of(spell?spelling():[]),
      noteTools.of(noteMode()),
      EditorView.updateListener.of(changed)
    ]
  })
  saved=state.doc
  if(view) view.setState(state)
  else view=new EditorView({state,parent:$('#editor')})
  view.scrollDOM.scrollTop=0
  if(narrow.matches) side=false
  appearance()
  lastActive=undefined
  updateOutline();updateCount()
  if(activeTab==='files') files()
  refreshConnections()
  if(!doc.text || cursor || doc.draft || (session && !isGuide)) view.focus()
  if(cursor) view.dispatch({effects:EditorView.scrollIntoView(state.selection.main.head,{y:'center'})})
}

function clearFailure() {
  saveError=''
  savePaused=false
}
function reportFailure(error) {
  const first=!saveError
  saveError=error.message || 'Não foi possível salvar.'
  savePaused=!error.retry
  status()
  if(!dirty) return
  if(savePaused) toast('Salvamento automático pausado. Use Ctrl+Shift+S para salvar uma cópia.')
  else if(first) toast('Não foi possível salvar agora. O Lume vai tentar de novo.')
}

function cursorPosition() {
  return (leaving?.selection ?? view.state.selection).main.head
}
function checkpoint() {
  if(!session) return Promise.resolve()
  return request('checkpoint',{cursor:cursorPosition(),guide:isGuide})
}
let warned=false
async function rememberSession() {
  try {await checkpoint();warned=false}
  catch {
    if(!warned) toast('Não foi possível guardar a sessão para a próxima abertura.')
    warned=true
  }
}

async function writeChanges() {
  const snapshot=view.state.doc
  if(isGuide || snapshot.eq(saved) || savePaused) return
  if(file.path) {
    await save(false,true)
  } else if(session) {
    await request('draft',{text:snapshot.toString(),cursor:cursorPosition()})
    saved=snapshot
    clearFailure()
    status()
  }
}

async function save(as=false,automatic=false) {
  const snapshot=view.state.doc
  const suggestion=!file.path && !isGuide ? (outline(view.state)[0]?.text.slice(0,85).replace(/[<>:"/\\|?*]/g,'').trim()||'Sem título')+'.md' : file.name
  const result=await request('save',{text:snapshot.toString(),name:suggestion,saveAs:as,automatic})
  if(!result) {
    if(automatic) throw Error('Falha ao gravar o arquivo.')
    return false
  }
  const relocated=file.path!==result.path
  file=result
  saved=snapshot
  clearFailure()
  isGuide=false
  if(relocated) {
    resolveImage=imageResolver()
    currentRelative=relativeFor(file.path,folder)
    view.dispatch({effects:visual.reconfigure(display())})
    if(activeTab==='files') files()
  }
  status()
  await rememberSession()
  if(relocated && folder) {
    try {await setFolder('refresh')}
    catch {toast('Arquivo salvo. Atualize a pasta para rever os links.');return !dirty}
  }
  if(currentRelative) book.record(currentRelative,scanNotes(snapshot.toString()))
  if(!automatic) {syncActive();refreshConnections()}
  if(!automatic && (!focus || relocated)) toast('Arquivo salvo')
  return !dirty
}
async function mayLeave(exit=false) {
  leaving={selection:view.state.selection,scroll:view.scrollSnapshot()}
  // An unnamed draft survives closing. Replacing it with a different note
  // still requires an explicit decision, even when its recovery copy is safe.
  if(session && dirty && (file.path || exit || !view.state.doc.length)) {
    try {await writeChanges()} catch(error) {reportFailure(error)}
  }
  if(saveError) {
    const choice=await dialog('Não foi possível salvar',saveError+' Você pode guardar a edição em outro arquivo.',[
      ['discard','Descartar','danger'],['cancel','Cancelar','outline'],['copy','Salvar como…','primary']
    ])
    if(choice==='discard' && exit && !file.path) await request('new')
    return choice==='discard' || (choice==='copy' && await save(true))
  }
  const unnamed=!file.path && !isGuide && view.state.doc.length>0
  if(!dirty && (!unnamed || exit)) return true
  if(unnamed && session) {
    const choice=await dialog('Guardar o rascunho?', 'Salve este rascunho em um arquivo antes de trocar de nota ou descarte o texto.',[
      ['discard','Descartar','danger'],['cancel','Cancelar','outline'],['save','Salvar como…','primary']
    ])
    return choice==='discard' || (choice==='save' && await save(true))
  }
  const result=await dialog('Salvar as alterações?', 'Você editou “'+file.name+'”. O que deseja fazer antes de continuar?',[
    ['discard','Descartar','danger'], ['cancel','Cancelar','outline'], ['save','Salvar','primary']
  ])
  return result==='discard' || (result==='save' && await save())
}

function reconfigure(keepReading=false) {
  const shouldFocus=!keepReading||view.hasFocus||!view.state.doc.length
  const snapshot=view.scrollSnapshot()
  appearance()
  view.dispatch({effects:[
    visual.reconfigure(display()), focused.reconfigure(focus?focusMode:[]),
    checker.reconfigure(spell?spelling():[]), noteTools.reconfigure(noteMode()),snapshot
  ]})
  if(shouldFocus) view.focus()
}

async function chooseTheme() {
  theme=await pickTheme(theme)
  remember('theme',theme)
  appearance()
}

function showPanel(tab) {
  side=true
  if(focus){focus=false;reconfigure()}
  selectTab(tab)
  appearance()
}
async function setFolder(op) {
  const result=await request(op)
  if(!result) return false
  folder=result
  currentRelative=relativeFor(file.path,folder)
  if(op==='folder') {
    tagFilter=null;$('#filter').value=''
    // The open folder is the limit for images above the note.
    resolveImage=imageResolver()
    view.dispatch({effects:visual.reconfigure(display())})
  }
  syncActive()
  // Index in the background. Opening a note never waits for the other files.
  book.index(folder).catch(error=>toast(error.message))
  if(activeTab==='files') files()
  if(op==='folder') await rememberSession()
  return true
}
const slug=s=>s.normalize('NFC').trim().toLocaleLowerCase('pt-BR')
function jumpTo(value,tag=false) {
  const wanted=slug(value)
  const doc=view.state.doc
  const offset=tag?tokens(doc.toString(),0,syntaxTree(view.state)).find(t=>t.tag && (slug('#'+t.tag)===wanted||slug('#'+t.tag).startsWith(wanted+'/')))?.from: outline(view.state).find(h=>slug(h.text)===wanted)?.from
  if(offset==null||offset<0) {
    const meta=tag && frontMatter(doc.toString())
    if(meta && properties(meta.source).tags.some(t=>slug('#'+t)===wanted||slug('#'+t).startsWith(wanted+'/'))) {
      view.dispatch({selection:{anchor:meta.start},scrollIntoView:true})
      view.focus()
      return
    }
    toast('Trecho não encontrado · '+value)
    return
  }
  view.dispatch({selection:{anchor:doc.lineAt(offset).to},effects:EditorView.scrollIntoView(offset,{y:'start',yMargin:48})})
  if(narrow.matches){side=false;appearance()}
  view.focus()
}
async function switchTo(path,heading) {
  if(path!==currentRelative) {
    if(!await mayLeave()) return
    const result=await request('openRelative',{relative:path})
    if(!result) return
    tagFilter=null
    load(result,path)
    await rememberSession()
  }
  if(heading) jumpTo(heading)
  else if(narrow.matches){side=false;appearance()}
}
async function follow({target,heading}) {
  if(!target){if(heading) jumpTo(heading);return}
  if(!folder) {
    const choice=await dialog('Localizar a nota','Escolha a pasta que contém “'+target+'” para ativar as conexões.',[
      ['cancel','Cancelar','outline'],['ok','Abrir pasta','primary']])
    if(choice!=='ok' || !await setFolder('folder')) return
    showPanel('connections')
  }
  const match=book.resolve(target)
  if(match?.relative) return switchTo(match.relative,heading)
  if(match?.choices) {
    const list=element('div',null,'note-choices')
    match.choices.forEach((path,i)=>{
      const button=element('button',path)
      button.value='note'+i
      list.append(button)
    })
    const choice=await dialog('Escolha a nota',list,[['cancel','Cancelar','outline']])
    if(choice.startsWith('note')) return switchTo(match.choices[Number(choice.slice(4))],heading)
    return
  }
  let relative=target.replaceAll('\\','/').replace(/^\/+/,'')
  if(relative.startsWith('./')) relative=(currentRelative||'').replace(/[^/]*$/,'')+relative.slice(2)
  if(!/\.md$/i.test(relative)) relative+='.md'
  if(relative.split('/').some(name=>!name||/^[.]|[. ]$|[<>:"|?*]/.test(name))) {
    await dialog('Nota não encontrada','Confira o nome e o caminho de “'+target+'” dentro da pasta aberta.')
    return
  }
  const answer=await dialog('Criar a nota vinculada?', 'O arquivo “'+relative+'” não foi encontrado em “'+folder.name+'”.',[
    ['cancel','Cancelar','outline'],['create','Criar nota','primary']])
  if(answer!=='create'||!await mayLeave()) return
  const doc=await request('createNote',{relative})
  if(!doc) return
  tagFilter=null
  load(doc,relative)
  view.dispatch({selection:{anchor:view.state.doc.length},scrollIntoView:true})
  view.focus()
  await rememberSession()
  await setFolder('refresh')
}

async function run(action,value) {
  if(!view || closing || document.querySelector('dialog[open]')) {
    if(action==='close' && !closing) notify('closeCancelled')
    return
  }
  if(busy) {
    if(action==='close') closePending=true
    return
  }
  commitCell()
  hideMenu()
  busy=true
  const transition=transitions.has(action)
  try {
    if(transition) await autosave.pause()
    switch(action) {
      case 'new': case 'open': case 'openRelative': case 'guide': case 'close': {
        if(!await mayLeave(action==='close')) break
        if(action==='close') {
          try {await checkpoint()}
          catch(error) {
            const choice=await dialog('Não foi possível lembrar a sessão', error.message,[
              ['cancel','Cancelar','outline'],['exit','Fechar mesmo assim','primary']
            ])
            if(choice!=='exit') break
          }
          closing=true
          notify('close')
          return
        }
        if(action==='guide'||action==='new') {
          await request('new',{guide:action==='guide'})
          load(action==='guide'?reading:blank)
          selectTab('outline')
          await rememberSession()
        } else {
          const doc=await request(action,{relative:value})
          if(!doc) break
          // Reloading the open note would discard its undo history. Only do it
          // when the file was changed outside the editor.
          if(doc.path===file.path && doc.text.replace(/\r\n?/g,'\n')===view.state.doc.toString()) {
            saved=view.state.doc
            clearFailure()
            if(narrow.matches) side=false
            appearance()
            view.focus()
          } else load(doc,value)
          await rememberSession()
        }
        break
      }
      case 'save': case 'saveAs': await save(action==='saveAs'); break
      case 'history': {
        if(!file.path) {
          await dialog('Histórico de versões','Salve a nota com Ctrl+S para iniciar o histórico diário deste arquivo.')
          break
        }
        if(dirty && !await save(false,true)) break
        const atStart=view.state.doc
        const revision=await chooseRevision(file.name,atStart.toString())
        if(!revision || atStart!==view.state.doc) break
        await request('backupBeforeRestore')
        if(atStart!==view.state.doc) {toast('O texto mudou. Abra o histórico novamente.');break}
        view.dispatch({
          changes:{from:0,to:atStart.length,insert:revision.text},selection:{anchor:0},
          annotations:isolateHistory.of('full'),scrollIntoView:true,userEvent:'input.restore'
        })
        view.focus()
        try {await writeChanges()} catch(error) {reportFailure(error);break}
        toast('Versão restaurada · Ctrl+Z para desfazer')
        break
      }
      case 'folder':
        if(await setFolder('folder')) showPanel(activeTab==='connections'?'connections':'files')
        break
      case 'refresh':await setFolder('refresh');break
      case 'outline': case 'files': case 'connections':selectTab(action);break
      case 'showConnections':showPanel('connections');break
      case 'tools':
        toolsVisible=!toolsVisible;remember('showTools',toolsVisible);appearance()
        break
      case 'wiki':case 'tag':
        if(narrow.matches){side=false;appearance()}
        if(!insertToken(view,action==='tag')) toast('Selecione um trecho de uma única linha.')
        break
      case 'filterTag':tagFilter=value;showPanel('connections');$('#connections').scrollTop=0;break
      case 'clearTag':tagFilter=null;refreshConnections();break
      case 'locateTag':jumpTo('#'+value,true);break
      case 'follow':await follow(value);break
      case 'graph': {
        const item=await showGraph(book,file.name)
        if(item?.link) await follow(item.link)
        else if(item?.path) await switchTo(item.path)
        break
      }
      case 'sidebar':
        if(focus){focus=false;side=true;reconfigure()} else side=!side
        if(!narrow.matches) remember('showPanel',side)
        appearance();break
      case 'find':openSearchPanel(view);break
      case 'theme':await chooseTheme();break
      case 'table':
        if(source || !view.state.selection.main.empty) format(view,'table')
        else await tableDialog(view)
        break
      case 'math': case 'equation':
        if(source) format(view,action)
        else await mathDialog(view,action==='equation')
        break
      case 'help':await shortcuts();break
      case 'about': {
        const body=element('div')
        const notes=element('details')
        notes.append(element('summary','Licença do Lume, créditos e licenças de terceiros'),element('pre',await request('notices')))
        body.append(element('p','Editor local de Markdown para Windows. Software livre sob a GNU GPL 3.0, sem garantias. Inclui CodeMirror, KaTeX, Hunspell, o dicionário brasileiro VERO e paletas adaptadas de Catppuccin e Tokyo Night.'),notes)
        await dialog('Lume 0.4.2',body)
        break
      }
      case 'selectAll':view.focus();selectAll(view);break
      case 'source':source=!source;reconfigure();break
      case 'leaveFocus':focus=false;reconfigure(true);break
      case 'focus':focus=!focus;reconfigure(true);break
      case 'spell':
        spell=!spell;remember('spell',spell)
        view.dispatch({effects:checker.reconfigure(spell?spelling():[])})
        appearance()
        toast(spell?'Corretor de português ativado':'Corretor desativado')
        break
      case 'zoomIn': case 'zoomOut': case 'reset':
        zoom=action==='reset'?18:zoom+(action==='zoomIn'?1:-1)
        appearance();remember('zoom',zoom); toast('Texto · '+zoom+' px');break
      case 'undo':undo(view);view.focus();break
      case 'redo':redo(view);view.focus();break
      case 'html': case 'pdf': {
        const {success,missing}=await exportDocument(action,file.name,view.state.doc.toString(),resolveImage)
        if(success) toast(missing?'Exportado com imagens ausentes. Confira os caminhos locais.':action.toUpperCase()+' exportado')
        break
      }
      default:
        if(!format(view,action,value) && action==='link') {
          toast('Este trecho já é um vínculo entre notas.')
          view.focus()
        }
    }
  } catch(error) {
    await dialog('Não foi possível concluir', error.message)
  } finally {
    if(action==='close' && !closing) notify('closeCancelled')
    busy=false
    if(!closing && transition) {
      if(leaving) {
        const previous=leaving
        leaving=null
        view.focus()
        view.dispatch({selection:previous.selection,effects:previous.scroll})
        // A native modal may move the browser selection to its cancel button
        // without moving CodeMirror's cursor. Reconcile both before typing.
        const range=previous.selection.main
        const start=view.domAtPos(range.anchor)
        const end=view.domAtPos(range.head)
        document.getSelection()?.setBaseAndExtent(start.node,start.offset,end.node,end.offset)
      }
      autosave.resume(dirty && !savePaused)
    }
    if(closePending && !closing) {
      closePending=false
      if(action!=='close') void run('close')
    }
  }
}

function keyboard(e) {
  if(e.isComposing || document.querySelector('dialog[open]') || !view) return
  if(e.key==='Escape' && document.querySelector('.cm-tooltip-autocomplete')) return
  if(e.target.closest('input,textarea') && e.key==='Escape') return
  const key=e.key.toLowerCase()
  let action
  if(e.key==='F1') action='help'
  if(e.key==='F8') action='focus'
  if(e.key==='Escape' && $('#popup').hidden) {
    if(narrow.matches&&side&&!focus) action='sidebar'
    else if(focus && !e.target.closest('.cm-panel')) action='focus'
  }
  if((e.ctrlKey || e.metaKey) && !e.altKey) {
    const fields=e.target.closest('input,textarea')
    if(fields && !['s','n','o','p','f'].includes(key)) return
    if(!fields && !view.hasFocus && !e.shiftKey) action={a:'selectAll',z:'undo',y:'redo'}[key]
    if(e.shiftKey) action={s:'saveAs',o:'folder',l:'sidebar',z:'redo','+':'zoomIn',m:'equation',f:'tools',k:'showConnections'}[key]
    else if(!action) action={
      s:'save',n:'new',o:'open',p:'pdf',f:'find',h:'find',b:'bold',i:'italic',k:'link',
      '0':'paragraph','1':'h1','2':'h2','3':'h3','/':'source','=':'zoomIn','+':'zoomIn',
      '-':'zoomOut',m:'math'
    }[key]
    if(e.code==='Slash'||e.code==='IntlRo') action='source'
  }
  if(e.ctrlKey&&e.altKey&&key==='0') action='reset'
  if(action) {e.preventDefault(); e.stopPropagation();run(action)}
}

async function start() {
  connectControls((name,value)=>name==='welcome'?showWelcome():run(name,value), e=>view && spell && spellMenu(view,e))
  connectTabs(run)
  window.addEventListener('lume:cellstatus',()=>{if(view) status()})
  listenClosing(()=>{
    // Questions about unsaved text stay open. Any other dialog is cancelled.
    const open=$('dialog[open]')
    if(open && !leaving) {
      open.close('cancel')
      if(busy) {closePending=true;return}
    }
    run('close')
  })
  // A user may spend longer than the host watchdog reading a confirmation.
  // Let the native window know the renderer is responsive before waiting.
  new MutationObserver(()=>{
    if((leaving || closePending) && $('#dialog').open) {
      closePending=false
      notify('closeCancelled')
    }
  }).observe($('#dialog'),{attributes:true,attributeFilter:['open']})
  function activateWebLink(e) {
    const el=e.target.closest('[data-web]')
    if(!el || e.altKey || (e.type==='keydown'?e.key!=='Enter':e.button!==0)) return
    const url=webAddress(el.dataset.web)
    if(!url) return
    e.preventDefault()
    e.stopPropagation()
    if(e.type!=='mousedown' && !e.repeat && e.detail<2) request('external',{url}).catch(err=>toast(err.message))
  }
  for(const type of ['mousedown','click','keydown']) $('#editor').addEventListener(type,activateWebLink,true)
  $('#filter').oninput=files
  $('#shade').onclick=()=>run('sidebar')
  narrow.addEventListener('change',()=>{ side=!narrow.matches && setting('showPanel','false')==='true';appearance() })
  document.addEventListener('keydown',keyboard,true)
  appearance()
  let initial=null, error
  try { initial=await request('ready') } catch(e) { error=e }
  session=initial?.session===true
  const doc=session?initial.doc:initial
  if(session && initial.folder) folder=initial.folder
  load(doc || blank,null,session?initial.cursor:0)
  if(folder) {
    const tab=setting('lastPanel','files')
    selectTab(['outline','connections'].includes(tab)?tab:'files')
    book.index(folder).catch(e=>toast(e.message))
  }
  if(session && doc && !initial.warning) void rememberSession()
  if(session && initial.warning) toast(initial.warning,10000)
  window.addEventListener('blur',()=>{if(dirty && !savePaused) void autosave.flush()})
  notify('loaded')
  if(error) await dialog('Não foi possível abrir o arquivo',error.message)
  else if(initial?.firstRun && !initial.warning && setting('welcomeSeen','no')!=='yes') await showWelcome()
}
async function showWelcome() {
  if(!view || busy || closing || document.querySelector('dialog[open]')) return
  hideMenu()
  const result=welcome()
  remember('welcomeSeen','yes')
  const choice=await result
  if(closing || busy) return
  if(['open','guide','folder'].includes(choice)) return run(choice)
  if(narrow.matches && side) {side=false;appearance()}
  view.focus()
}
start().catch(error=>dialog('O editor não pôde iniciar',error.message))

