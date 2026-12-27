import {scanNotes} from './note-parser.js'
self.onmessage = ({data})=>{
  try { self.postMessage(scanNotes(data)) }
  catch { self.postMessage(null) }
}
