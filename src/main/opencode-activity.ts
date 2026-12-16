import type {TerminalActivitySnapshot} from '../shared/terminal';
import {randomUUID} from 'node:crypto';
import {createServer, type Socket} from 'node:net';
import {pathToFileURL} from 'node:url';


// This channel is display-only. Provider events can never send terminal input.
export class OpenCodeActivity {
  private readonly token=randomUUID();
  private readonly sockets=new Set<Socket>();
  private readonly server=createServer(socket=>this.accept(socket));
  private connected=false;
  private closed=false;
  private notice?:string;
  private turn=0;
  private activity?:TerminalActivitySnapshot;
  poll(){return this.activity}
  private transition(status:TerminalActivitySnapshot['status'],reason:TerminalActivitySnapshot['reason']){
    this.activity={revision:(this.activity?.revision??0)+1,runId:String(this.turn),status,reason};
  }
  private previous='';
  private reply='';
  answer(){return this.reply ? {turn:this.turn,text:this.reply} : undefined}
  private current='';
  private streaming=false;
  thinking(){
    const text=this.previous+this.current;
    return text || this.streaming ? {turn:this.turn,text,streaming:this.streaming} : undefined;
  }
  private static readonly retry='Retrying an empty tool response…';
  private timer?:ReturnType<typeof setTimeout>;

  async start(plugin:string) {
    await new Promise<void>((resolve,reject)=>{
      this.server.once('error',reject);
      this.server.listen(0,'127.0.0.1',()=>resolve());
    });
    const address=this.server.address();
    if(!address || typeof address==='string')throw Error('OpenCode activity unavailable');
    this.timer=setTimeout(()=>{if(!this.connected)this.event('unavailable')},15000);
    return {
      RIFT_ACTIVITY_PORT:String(address.port), RIFT_ACTIVITY_TOKEN:this.token,
      OPENCODE_CONFIG_CONTENT:JSON.stringify({plugins:[pathToFileURL(plugin).href]}),
      OPENCODE_CLI_CONFIG_CONTENT:JSON.stringify({mini:{tools:'show',thinking:'hide',shell_output:'hide'}})
    };
  }
  private accept(socket:Socket) {
    if(this.closed || this.connected || this.sockets.size>=4){socket.destroy();return}
    this.sockets.add(socket);
    let authorized=false, buffer='';
    socket.setEncoding('utf8');
    socket.setTimeout(3000,()=>socket.destroy());
    socket.on('error',()=>socket.destroy());
    socket.on('close',()=>{
      this.sockets.delete(socket);
      if(authorized && !this.closed)this.event('unavailable');
    });
    socket.on('data',chunk=>{
      buffer+=chunk;
      let end;
      while((end=buffer.indexOf('\n'))>=0){
        if(end>(authorized?100000:64)){socket.destroy();return}
        const line=buffer.slice(0,end);
        buffer=buffer.slice(end+1);
        if(!authorized){
          if(this.connected || line!==this.token){socket.destroy();return}
          authorized=this.connected=true;
          clearTimeout(this.timer);
          this.notice=undefined;
          socket.setTimeout(0);
          this.server.close();
          continue;
        }
        this.event(line);
      }
      if(buffer.length>(authorized?100000:64))socket.destroy();
    });
  }
  private event(type:string){
    let value='';
    if(type.startsWith('[')){
      try {
        const pair=JSON.parse(type);
        if(!Array.isArray(pair)||pair.length!==2||!pair.every(v=>typeof v==='string'))return;
        [type,value]=pair;
      } catch {return}
    }
    switch(type){
      case 'reply': this.reply=value.slice(0,16384); return;
      case 'thinking':
        this.previous=(this.previous+this.current).slice(-16384);
        if(this.previous)this.previous+='\n\n';
        this.current='';
        this.streaming=true;
        return;
      case 'delta':
        if(this.streaming)this.current=(this.current+value).slice(0,16384);
        return;
      case 'thought':
        if(value)this.current=value.slice(0,16384);
        this.streaming=false;
        return;
      case 'turn':
        this.turn++;
        this.transition('working','execution-started');
        this.reply='';
        this.previous=this.current='';
        this.streaming=false;
        this.notice=undefined;
        return;
      case 'end':
      case 'interrupted':
      case 'failed':
      case 'empty':
        if(this.activity?.status!=='working')return;
        this.streaming=false;
        this.notice=type==='empty'?'No tool call or answer received. Try another model.':undefined;
        if(type==='end')this.transition('response-observed','response-stop-observed');
        else if(type==='interrupted')this.transition('cancelled','interrupted');
        else this.transition('error','response-failure-observed');
        break;
      case 'retry': this.notice=OpenCodeActivity.retry; break;
      case 'unavailable':
        this.streaming=false;
        if(this.activity?.status==='working')this.transition('unknown','correlation-lost');
        this.notice='OpenCode tool recovery unavailable.'; break;
    }
  }
  snapshot(){return this.notice}
  close(){
    this.closed=true;
    this.streaming=false;
    clearTimeout(this.timer);
    this.server.close();
    for(const socket of this.sockets)socket.destroy();
    if(this.notice===OpenCodeActivity.retry)this.notice=undefined;
  }
}
