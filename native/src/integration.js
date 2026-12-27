(async ()=>{
  const send = x=>chrome.webview.postMessage(x)
  let sequence=100000
  const rpc=(op,data={})=>new Promise((resolve,reject)=>{
    const id=++sequence
    const receive=({data})=>{
      if(data.id!==id)return
      chrome.webview.removeEventListener('message',receive)
      if(data.ok) resolve(data.value)
      else reject(Error(data.error))
    }
    chrome.webview.addEventListener('message',receive)
    send({id,op,...data})
  })
  const wait=async f=>{
    const until=Date.now()+9000
    while(!f()&&Date.now()<until)await new Promise(r=>setTimeout(r,150))
    if(!f())throw Error('Tempo esgotado em '+String(f))
  }
  try{
    if(await rpc('external',{url:'https://example.invalid/preview?q=1'})!==null)throw Error('Links externos nos testes')
    const folder=await rpc('folder')
    if(!folder.files.some(f=>f.name==='Prova.md'))throw Error('Pasta')
    if(!(await rpc('read',{relative:'Prova.md'})).includes('palvra'))throw Error('Leitura')
    await wait(()=>document.querySelector('#editor .lm-typo'))
    if(!document.querySelector('#editor .katex'))throw Error('Matemática')
    document.querySelector('button[data-menu=export]').click()
    document.querySelector('#popup button[data-act=pdf]').click()
    await wait(()=>document.querySelector('#printDialog')?.open && document.querySelector('#printConfirm')?.disabled===false)
    document.querySelector('#printConfirm').click()
    await wait(()=>document.querySelector('#toast')?.textContent?.includes('PDF exportado'))
    const original=await rpc('read',{relative:'Prova.md'})
    await rpc('save',{automatic:true,text:original+'\nNova linha de teste.\n'})
    const prior=await rpc('history')
    if(!prior.length)throw Error('Histórico vazio')
    const previous=await rpc('revision',{revisionId:prior[0].id})
    if(previous.text!==original)throw Error('Conteúdo do histórico')
    await rpc('backupBeforeRestore')
    if(!(await rpc('history')).some(f=>f.restore))throw Error('Cópia de segurança')
    const created=await rpc('createNote',{relative:'Página.md'})
    if(created.text!=='# Página\n\n')throw Error('Criação')
    if(!(await rpc('refresh')).files.some(f=>f.relative==='Página.md'))throw Error('Atualização')
    send({op:'tested',ok:true})
  }catch(e){send({op:'tested',ok:false,detail:String(e)})}
})()
