import type {TerminalActivitySnapshot} from '../../shared/terminal';

// Native Codex OSC 7501 is display-only. A child process could emit it too.
// Never use this signal for permissions, verification or terminal input.
export class CodexStatus {
  private tail='';
  private run=0;
  private snapshot?:TerminalActivitySnapshot;

  read(chunk:string){
    const data=this.tail+chunk;
    // Keep only an unfinished frame across PTY writes, never replay a completed one.
    const start=data.lastIndexOf('\x1b]');
    const pending=start>=0 && data.length-start<=192 ? data.slice(start) : '';
    this.tail=pending && !/\x07|\x1b\\/.test(pending) ? pending : data.endsWith('\x1b')?'\x1b':'';
    for(const match of data.matchAll(/\x1b\]7501;state=([a-z_-]+):app=codex(?::(?:kind|id)=[\w.-]{1,64}){0,2}(?:\x07|\x1b\\)/g)){
      const active=this.snapshot?.status==='working'||this.snapshot?.status==='waiting';
      switch(match[1]){
        case 'working':
          if(!active)this.run++;
          this.set('working','execution-started');
          break;
        case 'waiting':
        case 'needs_input':
          if(active)this.set('waiting','provider-idle-observed');
          break;
        case 'done':
          if(active)this.set('response-observed','response-stop-observed');
          break;
        case 'idle':
          if(active)this.set('unknown','provider-idle');
          break;
        case 'error':
          if(active)this.set('error','response-failure-observed');
          break;
        default:
          if(active)this.set('unknown','correlation-lost');
      }
    }
    return this.snapshot;
  }

  private set(status:TerminalActivitySnapshot['status'],reason:TerminalActivitySnapshot['reason']){
    if(this.snapshot?.status!==status)
      this.snapshot={revision:(this.snapshot?.revision??0)+1,runId:String(this.run),status,reason};
  }
}
