// A single writer owns the current document. Navigation and manual saves wait
// for the previous snapshot before changing the native file handle.
export class Autosave {
  constructor(write, report, delay=1000, maximum=6000) {
    this.write=write
    this.report=report
    this.delay=delay
    this.maximum=maximum
    this.paused=false
    this.running=null
    this.queued=false
    this.failures=0
  }
  schedule() {
    if(this.paused) return
    clearTimeout(this.timer)
    this.timer=setTimeout(()=>this.flush(),this.delay)
    this.limit??=setTimeout(()=>this.flush(),this.maximum)
  }
  cancel() {
    clearTimeout(this.timer)
    clearTimeout(this.limit)
    clearTimeout(this.retryTimer)
    this.limit=null
    this.queued=false
  }
  async flush() {
    this.cancel()
    if(this.paused) return
    if(this.running) {
      this.queued=true
      return this.running
    }
    this.running=Promise.resolve().then(this.write).then(()=>{this.failures=0},error=>{
      this.report(error)
      // Another program may hold the file for a moment. A real conflict has no retry flag.
      if(error?.retry && !this.paused)
        this.retryTimer=setTimeout(()=>this.flush(),Math.min(2000*2**this.failures++,30000))
    })
    try {await this.running}
    finally {
      this.running=null
      if(this.queued && !this.paused) void this.flush()
    }
  }
  async pause() {
    this.paused=true
    this.cancel()
    await this.running
  }
  resume(pending) {
    this.paused=false
    if(pending) this.schedule()
  }
}

export function resumePosition(cursor,length) {
  return Number.isSafeInteger(cursor) ? Math.max(0,Math.min(cursor,length)) : 0
}
