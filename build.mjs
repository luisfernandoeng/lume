import { build } from 'esbuild'
import { readFile, copyFile, mkdir, writeFile, readdir } from 'node:fs/promises'
import { readFileSync } from 'node:fs'

await mkdir('dist', {recursive:true})
const result = await build({
  entryPoints:['src/app.js','src/spell-worker.js','src/index-worker.js'], bundle:true, outdir:'dist', platform:'browser',
  target:['chrome115'], minify:true, legalComments:'inline', metafile:true,
  loader:{'.md':'text', '.txt':'text', '.dic':'text', '.aff':'text'},
  plugins:[{name:'katex-offline',setup(ctx) {
    ctx.onResolve({filter:/^paper-katex$/},()=>({path:'paper-katex',namespace:'fonts'}))
    ctx.onLoad({filter:/.*/,namespace:'fonts'},async()=>{
      const css=await readFile('node_modules/katex/dist/katex.min.css','utf8')
      const contents=css.replace(/src:url\((fonts\/[\w-]+\.woff2)\)[^}]+/g,(_,path)=>
        'src:url(data:font/woff2;base64,'+readFileSync('node_modules/katex/dist/'+path).toString('base64')+') format("woff2")')
      if(contents.includes('url(fonts/')) throw new Error('Faltam fontes matemáticas.')
      return {contents,loader:'text'}
    })
  }}]
})
await copyFile('src/index.html', 'dist/index.html')
await copyFile('assets/lume.svg', 'dist/lume.svg')

const packages = new Set(Object.keys(result.metafile.inputs)
  .map(name => name.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)/)?.[1]).filter(Boolean))
const notices = [await readFile('LICENSE','utf8')]
notices.push('Núcleo Hunspell usado por hunspell-asm 4.0.2\nhttps://github.com/hunspell/hunspell\n'+
  await readFile('desktop/third-party/Hunspell/license.hunspell','utf8'))
notices.push('Dicionário VERO distribuído em dictionary-pt 4.0.0\nhttps://registry.npmjs.org/dictionary-pt/-/dictionary-pt-4.0.0.tgz')
for (const name of [...packages].sort()) {
  const root = 'node_modules/' + name
  const files = (await readdir(root)).filter(file => /^license/i.test(file))
  const {version,license,author} = JSON.parse(await readFile(root + '/package.json','utf8'))
  notices.push(name + ' ' + version)
  if (!files.length) {
    if (name !== 'emscripten-wasm-loader' || license !== 'MIT') throw new Error('Licença ausente em ' + name)
    const licenseText = await readFile('node_modules/hunspell-asm/LICENSE','utf8')
    notices.push(licenseText.replace(/^Copyright .*$/m,'Copyright (c) '+author))
  }
  for (const file of files) notices.push(await readFile(root + '/' + file, 'utf8'))
}
const webview = 'desktop/third-party/WebView2'
notices.push('Catppuccin · https://catppuccin.com/palette/\nAdaptação das quatro paletas aos componentes do Lume.\n'+await readFile('themes/Catppuccin-LICENSE.txt','utf8'))
notices.push('Tokyo Night · https://github.com/folke/tokyonight.nvim\nAdaptação das cores de Day, Night, Storm e Moon ao Lume, incluindo contrastes e cores de destaque.\n'+await readFile('themes/Tokyo-Night-LICENSE.txt','utf8'))
for(const file of await readdir(webview)) {
  notices.push('Microsoft Edge WebView2 SDK • ' + file, await readFile(webview + '/' + file,'utf8'))
}
await writeFile('dist/TERCEIROS.txt', notices.join('\n\n'))
console.log('Interface compilada. Bibliotecas do editor incluídas:', packages.size)
await import('./pack.mjs')
