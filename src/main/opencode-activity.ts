import {randomUUID} from 'node:crypto';
import {createServer, type Socket} from 'node:net';
import {pathToFileURL} from 'node:url';
import type {OpenCodeItem} from '../shared/terminal';

// This channel is display-only. Provider events can never send terminal input.
export class OpenCodeActivity {
  private readonly token=randomUUID();
  private readonly sockets=new Set<Socket>();
  private readonly server=createServer(socket=>this.accept(socket));
  private connected=false;
  private closed=false;
  private items:OpenCodeItem[]=[];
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
      OPENCODE_CLI_CONFIG_CONTENT:JSON.stringify({mini:{tools:'hide',thinking:'hide'}})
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
        if(end>65536){socket.destroy();return}
        const line=buffer.slice(0,end);
        buffer=buffer.slice(end+1);
        if(!authorized){
          if(this.connected || line!==this.token){socket.destroy();return}
          authorized=this.connected=true;
          clearTimeout(this.timer);
          this.items=[];
          socket.setTimeout(0);
          this.server.close();
          continue;
        }
        try {
          const values:unknown=JSON.parse(line);
          if(!Array.isArray(values)||values.length!==3||!values.every(v=>typeof v==='string'))throw Error();
          this.event(values[0],values[1],values[2]);
        } catch {socket.destroy();return}
      }
      if(buffer.length>(authorized?65536:64))socket.destroy();
    });
  }
  private event(type:string,value='',id=''){
    const text=value.replace(/[\x00-\x08\x0b-\x1f\x7f]/g,'').slice(-8192);
    const thought=this.items.find(item=>item.kind==='thinking' && item.status==='running');
    if(type==='turn'){this.items=[];return}
    if(type==='thinking')this.items.push({kind:'thinking',label:'Thinking',text:'',status:'running'});
    if((type==='delta'||type==='thought') && thought){
      thought.text=(type==='delta'?thought.text+text:text||thought.text).slice(-8192);
      if(type==='thought')thought.status='done';
    }
    if(type==='tool' && id.length<=256)this.items.push({kind:'tool',id,label:text.slice(0,80),text:'',status:'running'});
    if(type==='detail'||type==='done'||type==='failed'){
      const tool=this.items.find(item=>item.kind==='tool' && item.id===id && item.status==='running');
      if(tool){
        if(type==='detail')tool.text=text.slice(0,240);
        else tool.status=type;
      }
    }
    if(['end','empty','unavailable'].includes(type)){
      for(const item of this.items)if(item.status==='running')item.status='stopped';
    }
    if(type==='retry'||type==='empty'||type==='unavailable'){
      const label=type==='retry'?'Retrying an empty tool response':type==='empty'?'No tool call or answer received. Try another model.':'OpenCode activity unavailable';
      this.items.push({kind:'notice',label,text:''});
    }
    while(this.items.length>24 || this.items.reduce((n,i)=>n+i.text.length,0)>24576)this.items.shift();
  }
  snapshot(){return this.items.map(item=>({...item}))}
  close(){
    this.closed=true;
    clearTimeout(this.timer);
    this.server.close();
    for(const socket of this.sockets)socket.destroy();
    this.event('end');
  }
}
