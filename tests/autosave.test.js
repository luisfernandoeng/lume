import test from 'node:test'
import assert from 'node:assert/strict'
import {Autosave,resumePosition} from '../src/autosave.js'

const settle=()=>new Promise(done=>setImmediate(done))

test('salva só o último texto após a pausa e cancela o temporizador antigo',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const writes=[]
  let text=''
  const auto=new Autosave(()=>writes.push(text),assert.fail)
  for(const letter of 'ação') {
    text+=letter
    auto.schedule()
    t.mock.timers.tick(250)
    await settle()
  }
  assert.deepEqual(writes,[])
  t.mock.timers.tick(750)
  await settle()
  assert.deepEqual(writes,['ação'])
  auto.schedule()
  auto.cancel()
  t.mock.timers.tick(10000)
  await settle()
  assert.deepEqual(writes,['ação'])
})

test('digitação contínua também cria um ponto de recuperação',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  let writes=0
  const auto=new Autosave(()=>writes++,assert.fail)
  for(let i=0;i<12;i++) {
    auto.schedule()
    t.mock.timers.tick(500)
    await settle()
  }
  assert.equal(writes,1)
})

test('uma edição durante uma escrita lenta gera só mais uma gravação',async()=>{
  let release
  const pending=new Promise(done=>{release=done})
  const writes=[]
  let text='a'
  const auto=new Autosave(async()=>{
    writes.push(text)
    await pending
  },assert.fail)
  const first=auto.flush()
  await settle()
  text='b'
  const middle=auto.flush()
  text='c'
  const last=auto.flush()
  assert.deepEqual(writes,['a'])
  release()
  await Promise.all([first,middle,last])
  await settle()
  assert.deepEqual(writes,['a','c'])
})

test('trocar de documento aguarda a gravação e impede um salvamento atrasado',async()=>{
  let release
  const pending=new Promise(done=>{release=done})
  const log=[]
  const auto=new Autosave(async()=>{
    log.push('gravando')
    await pending
    log.push('salvo')
  },assert.fail)
  void auto.flush()
  await settle()
  void auto.flush()
  const paused=auto.pause().then(()=>log.push('troca'))
  await settle()
  assert.deepEqual(log,['gravando'])
  release()
  await paused
  await auto.flush()
  assert.deepEqual(log,['gravando','salvo','troca'])
})

test('o erro é comunicado e libera a fila',async()=>{
  const errors=[]
  const auto=new Autosave(()=>{throw Error('conflito')},e=>errors.push(e.message))
  await auto.flush()
  assert.deepEqual(errors,['conflito'])
  assert.equal(auto.running,null)
})

test('a posição recuperada respeita os limites atuais do arquivo',()=>{
  assert.equal(resumePosition(15,5),5)
  assert.equal(resumePosition(-1,5),0)
  assert.equal(resumePosition(null,5),0)
  assert.equal(resumePosition(3,5),3)
})
