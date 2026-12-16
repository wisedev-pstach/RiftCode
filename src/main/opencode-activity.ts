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
      OPENCODE_CLI_CONFIG_CONTENT:JSON.stringify({mini:{tools:'show',thinking:'show',shell_output:'hide'}})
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
        if(end>64){socket.destroy();return}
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
      if(buffer.length>64)socket.destroy();
    });
  }
  private event(type:string){
    switch(type){
      case 'turn':
      case 'end': this.notice=undefined; break;
      case 'retry': this.notice=OpenCodeActivity.retry; break;
      case 'empty': this.notice='No tool call or answer received. Try another model.'; break;
      case 'unavailable': this.notice='OpenCode tool recovery unavailable.'; break;
    }
  }
  snapshot(){return this.notice}
  close(){
    this.closed=true;
    clearTimeout(this.timer);
    this.server.close();
    for(const socket of this.sockets)socket.destroy();
    if(this.notice===OpenCodeActivity.retry)this.notice=undefined;
  }
}
