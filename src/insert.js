import {isolateHistory} from '@codemirror/commands'
import {dialog,element,$} from './controls.js'
import {renderTex} from './math.js'

// Keep outside line breaks intact. After inserting, the caret belongs to a
// paragraph outside the formula/table, so the preview is visible straight away.
function insert(view,text,block) {
  const {state}=view
  const {from,to}=state.selection.main
  const before=state.sliceDoc(Math.max(0,from-2),from)
  const after=state.sliceDoc(to,Math.min(state.doc.length,to+2))
  const lead=!block||!before||before.endsWith('\n\n')?'':before.endsWith('\n')?'\n':'\n\n'
  const tail=block?(after.startsWith('\n\n')?'':after.startsWith('\n')?'\n':'\n\n'):''
  const value=lead+text+tail
  const anchor=from+value.length+(block&&after.startsWith('\n\n')?1:0)
  view.dispatch({
    changes:{from,to,insert:value},selection:{anchor},scrollIntoView:true,
    annotations:isolateHistory.of('full'),userEvent:'input.format'
  })
  view.focus()
}

export async function mathDialog(view, display) {
  const {from,to}=view.state.selection.main
  const selected=view.state.sliceDoc(from,to)
  const body=element('div',null,'math-input')
  const modes=element('div',null,'mode-choice')
  const inline=element('button','No texto')
  const block=element('button','Em bloco')
  inline.type=block.type='button'
  modes.append(inline,block)
  const input=element('textarea')
  input.setAttribute('aria-label','Expressão LaTeX')
  input.spellcheck=false
  input.placeholder='Exemplo   \\frac{a}{b}'
  input.value=selected||(display?'\\int_0^1 x^2\\,dx = \\frac{1}{3}':'x^2 + y^2')
  const preview=element('div',null,'math-preview')
  body.append(modes,input,preview)
  const answer=dialog('Fórmula em LaTeX',body,[['cancel','Cancelar','outline'],['add','Inserir','primary']])
  function refresh() {
    inline.setAttribute('aria-pressed',String(!display))
    block.setAttribute('aria-pressed',String(display))
    const text=input.value.trim()
    const validLines=display?!/\n\s*\n/.test(text):!text.includes('\n')
    const output=validLines && renderTex(text,display)
    if(output) preview.innerHTML=output
    else preview.textContent=!validLines?(display?'Retire as linhas em branco.':'Use o modo em bloco para várias linhas.'):'Digite uma expressão válida sem os cifrões.'
    $('#answers [value=add]').disabled=!output
  }
  inline.onclick=()=>{display=false;refresh();input.focus()}
  block.onclick=()=>{display=true;refresh();input.focus()}
  input.oninput=refresh
  input.onkeydown=e=>{
    if(e.key==='Enter' && (e.ctrlKey||!display)) {
      e.preventDefault()
      $('#answers [value=add]').click()
    }
  }
  refresh()
  input.focus();input.select()
  if(await answer==='add') {
    const text=input.value.trim()
    insert(view,display?'$$\n'+text+'\n$$':'$'+text+'$',display)
  } else view.focus()
}

export async function tableDialog(view) {
  const box=element('div',null,'dimensions')
  function field(title,defaultValue,max) {
    const label=element('label',title)
    const input=element('input')
    input.type='number'
    input.min=1;input.max=max;input.value=defaultValue;input.required=true
    input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('#answers [value=add]').click()}}
    label.append(input);box.append(label)
    return input
  }
  const columns=field('Colunas',3,30),rows=field('Linhas de dados',2,100)
  const answer=dialog('Inserir tabela',box,[['cancel','Cancelar','outline'],['add','Inserir','primary']])
  columns.focus();columns.select()
  if(await answer!=='add') {view.focus();return}
  const n=columns.valueAsNumber, m=rows.valueAsNumber
  const row=fn=>'| '+Array.from({length:n},(_,i)=>fn(i)).join(' | ')+' |'
  insert(view,[row(i=>'Coluna '+(i+1)),row(()=>'---'),...Array(m).fill(row(()=>''))].join('\n'),true)
}
