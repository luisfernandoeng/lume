import { readFile, mkdir, writeFile, readdir } from 'node:fs/promises'
import { brotliCompressSync, constants } from 'node:zlib'
await mkdir('packed',{recursive:true})
let initial=0, final=0
for(const name of await readdir('dist')) {
  const data=await readFile('dist/'+name)
  const packed=brotliCompressSync(data,{params:{
    [constants.BROTLI_PARAM_QUALITY]:8,
    [constants.BROTLI_PARAM_MODE]:constants.BROTLI_MODE_TEXT,
  }})
  await writeFile('packed/'+name+'.br',packed)
  initial+=data.length;final+=packed.length
}
console.log('Recursos do editor em bytes',initial,'→',final)

