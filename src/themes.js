import {$,element,icon,dialog} from './controls.js'
import './themes.css'
const groups=[
  ['Lume',{light:'Papel',dark:'Noite',sand:'Areia',forest:'Bosque'}],
  ['Catppuccin',{latte:'Latte',frappe:'Frappé',macchiato:'Macchiato',mocha:'Mocha'}],
  ['Tokyo Night',{'tokyo-day':'Day','tokyo-night':'Night','tokyo-storm':'Storm','tokyo-moon':'Moon'}]
]
export const names=Object.fromEntries(groups.flatMap(([family,entries])=>
  Object.entries(entries).map(([key,name])=>[key,(family==='Lume'?'':family==='Catppuccin'?'Catppuccin ':'Tokyo ')+name])))
export const isDark=theme=>!['light','sand','latte','tokyo-day'].includes(theme)

export async function pickTheme(current) {
  const group=element('div',null,'palette')
  for(const [family,entries] of groups) {
    const section=element('section')
    const choices=element('div',null,'swatches')
    section.append(element('h3',family),choices)
    for(const [id,name] of Object.entries(entries)) {
      const b=element('button')
      b.value=id
      b.dataset.theme=id
      b.setAttribute('aria-label',names[id])
      b.setAttribute('aria-pressed',String(current===id))
      b.append(element('strong','Aa'),name,element('em'))
      if(id===current) b.append(icon('Check'))
      choices.append(b)
    }
    group.append(section)
  }
  const result=await dialog('Tema do editor',group,[['cancel','Fechar','outline']])
  return Object.hasOwn(names,result)?result:current
}

