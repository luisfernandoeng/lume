import {request} from './bridge.js'
import {element,icon,dialog} from './controls.js'
import './history.css'

export async function chooseRevision(name,current) {
  const entries=await request('history')
  if(!entries.length) {
    await dialog('Histórico de versões','Ainda não há cópias desta nota. O Lume guarda a versão anterior à primeira gravação de cada dia neste computador.')
    return null
  }
  const content=element('div',null,'revisions')
  const label=element('p',name,'revision-name')
  const picker=element('select')
  picker.setAttribute('aria-label','Versão da nota')
  const preview=element('pre')
  preview.tabIndex=0
  preview.setAttribute('aria-label','Conteúdo da versão anterior')
  const detail=element('p',null,'revision-detail')
  detail.setAttribute('role','status')
  content.append(label,picker,preview,detail)
  for(const entry of entries) {
    const date=entry.date.split('-').reverse().join('/')
    const when=entry.restore?'Antes da restauração · '+(entry.time||''):'Cópia diária'
    const bytes=entry.size<1024?entry.size+' B':Math.ceil(entry.size/1024).toLocaleString('pt-BR')+' KB'
    picker.append(new Option(date+' · '+when+' · '+bytes,entry.id))
  }
  const result=dialog('Histórico de versões',content,[
    ['cancel','Fechar','outline'],['restore','Restaurar versão','primary']
  ])
  const restore=document.querySelector('#answers [value=restore]')
  if(!restore) return null
  restore.prepend(icon('History'))
  let selected, sequence=0
  async function load() {
    const ticket=++sequence
    selected=null
    restore.disabled=true
    preview.textContent=''
    detail.textContent='Carregando versão…'
    try {
      const version=await request('revision',{revisionId:picker.value})
      if(sequence!==ticket || !content.isConnected) return
      const text=version.text.replace(/\r\n?/g,'\n')
      selected={...version,text}
      preview.textContent=text.length?text.slice(0,100000):'Nota vazia'
      preview.scrollTop=0
      restore.disabled=text===current
      detail.textContent=text===current?'O conteúdo é igual ao da nota atual.':
        (text.length>100000?'Prévia parcial. A restauração inclui a nota inteira. ':'')+'Uma cópia da nota atual será guardada antes de restaurar.'
    } catch(error) {
      if(ticket===sequence) detail.textContent=error.message
    }
  }
  picker.onchange=load
  picker.focus()
  void load()
  const choice=await result
  sequence++
  if(choice!=='restore'||!selected) return null
  const confirm=await dialog('Restaurar esta versão?', 'O texto de “'+name+'” será substituído pela versão de '+selected.date.split('-').reverse().join('/')+'. A versão atual ficará disponível no histórico.',[
    ['cancel','Cancelar','outline'],['restore','Restaurar','primary']
  ])
  return confirm==='restore'?selected:null
}
