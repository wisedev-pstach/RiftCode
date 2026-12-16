import {spawnOwned} from '../remote-context/process-lifecycle';

/** Separates shared Context (sent once per warm session) from the per-file request. Main-only. */
export const FILE_REQUEST_SEPARATOR='\n<<<RIFT-FILE-REQUEST>>>\n';
export const joinFileRequest=(input:string)=>input.split(FILE_REQUEST_SEPARATOR).join('\n');

/** One long-lived, tool-less Claude CLI session reused for focused file explanations.
 * Each request is a new user message in the same conversation, so CLI startup and the shared
 * Context prefix are paid once. Turns are strictly serial; any abort/timeout retires the session. */
export class WarmClaudeSession {
 private owned;private buffer='';private waiter:{resolve(v:string):void;reject(e:Error):void}|null=null;private dead=false;private diagnostic='';
 /** Shared Context hash adopted by the first request; null while still fresh. */
 sharedKey:string|null=null;turns=0;lastUsed=Date.now();
 constructor(readonly key:string,executable:string,args:string[],options:{cwd:string;env:NodeJS.ProcessEnv}){
  this.owned=spawnOwned(executable,args,{cwd:options.cwd,env:options.env,stdio:['pipe','pipe','pipe']});
  const child=this.owned.child;
  child.stdout!.setEncoding('utf8').on('data',(data:string)=>{this.buffer+=data;if(this.buffer.length>400000){this.fail(Error('Generation output exceeds limit'));return;}let index;while((index=this.buffer.indexOf('\n'))>=0){const line=this.buffer.slice(0,index).trim();this.buffer=this.buffer.slice(index+1);if(line)this.event(line);}});
  child.stderr!.setEncoding('utf8').on('data',(data:string)=>{if(this.diagnostic.length<32000)this.diagnostic+=data;});
  child.stdin!.on('error',()=>{});
  child.once('error',()=>this.fail(Error('Could not start context generator; check the native CLI executable')));
  child.once('exit',()=>this.fail(Error(/not logged in|authentication|login required|please log in|invalid api key|unauthorized/i.test(this.diagnostic)?'CLI sign-in is required. Open this provider in a terminal, sign in, then retry. Rift does not read your credentials.':'Context generator session ended unexpectedly; retry this file.')));
 }
 get alive(){return !this.dead;}
 get busy(){return !!this.waiter;}
 private event(line:string){
  let e:any;try{e=JSON.parse(line);}catch{return;}
  if(e?.type!=='result'||!this.waiter)return;
  const waiter=this.waiter;this.waiter=null;
  if(e.permission_denials?.length){waiter.reject(Error('Context generation requires approval; action needed in the provider CLI. Nothing was accepted.'));return;}
  if(e.subtype!=='success'||e.is_error===true||typeof e.result!=='string'){waiter.reject(Error('Invalid generator result'));return;}
  waiter.resolve(e.result);
 }
 private fail(error:Error){if(this.dead)return;this.dead=true;const waiter=this.waiter;this.waiter=null;waiter?.reject(error);void this.owned.close();}
 ask(text:string,signal:AbortSignal,timeoutMs:number,onStarted?:()=>void):Promise<string>{
  if(this.dead)return Promise.reject(Error('Context generator session ended; retry this file.'));
  if(this.waiter)return Promise.reject(Error('Context generation is already in progress'));
  if(signal.aborted)return Promise.reject(Error('Generation cancelled'));
  this.turns++;this.lastUsed=Date.now();
  return new Promise<string>((resolve,reject)=>{
   const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',abort);this.lastUsed=Date.now();};
   // A turn cannot be cancelled in place: retire the whole session so no late result is reused.
   const abort=()=>{done();this.fail(Error('Generation cancelled'));};
   const timer=setTimeout(()=>{done();this.fail(Error(`Context analysis timed out after ${timeoutMs} ms. The CLI was stopped; last saved context is unchanged. Retry explicitly.`));},timeoutMs);
   this.waiter={resolve:v=>{done();resolve(v);},reject:e=>{done();reject(e);}};
   signal.addEventListener('abort',abort,{once:true});
   this.owned.child.stdin!.write(JSON.stringify({type:'user',message:{role:'user',content:text}})+'\n');onStarted?.();
  });
 }
 close(){this.fail(Error('Context generator disposed'));return this.owned.close();}
}

/** Reuse limits: a long conversation grows input and latency, so retire after a few files or when idle. */
export const warmLimits={turns:12,idleMs:10*60*1000,prewarm:2};
/** Several sessions per configuration: background workers run in parallel and a clicked file never waits behind them. */
export class WarmSessionPool {
 private sessions=new Set<WarmClaudeSession>();
 private usable(s:WarmClaudeSession){return s.alive&&s.turns<warmLimits.turns&&Date.now()-s.lastUsed<warmLimits.idleMs;}
 private sweep(){for(const s of this.sessions)if(!s.busy&&!this.usable(s)){this.sessions.delete(s);void s.close();}else if(!s.alive)this.sessions.delete(s);}
 /** An idle session for this configuration, preferring one that already holds the same shared Context. */
 get(key:string,create:()=>WarmClaudeSession,sharedKey?:string):WarmClaudeSession{
  this.sweep();
  const idle=[...this.sessions].filter(s=>s.key===key&&!s.busy&&this.usable(s));
  const match=idle.find(s=>s.sharedKey===sharedKey)??idle.find(s=>s.sharedKey===null);
  if(match)return match;
  if(idle.length){const stale=idle[0];this.sessions.delete(stale);void stale.close();}
  const session=create();this.sessions.add(session);return session;
 }
 /** Keep up to `count` started, idle sessions ready. Sends nothing. */
 warm(key:string,create:()=>WarmClaudeSession,count=warmLimits.prewarm){this.sweep();const have=[...this.sessions].filter(s=>s.key===key).length;for(let i=have;i<count;i++)this.sessions.add(create());}
 retire(session:WarmClaudeSession){this.sessions.delete(session);return session.close();}
 async dispose(){const all=[...this.sessions];this.sessions.clear();await Promise.allSettled(all.map(s=>s.close()));}
}
