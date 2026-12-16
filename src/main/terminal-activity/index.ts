import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {constants as C,openSync,closeSync,fstatSync,readSync,lstatSync,realpathSync,mkdtempSync,writeFileSync,readdirSync,unlinkSync,existsSync,rmSync} from 'node:fs';
import {basename,dirname,isAbsolute,join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import type {TerminalActivitySnapshot,TerminalProvider} from '../../shared/terminal';
import {helperSource} from './helper-source';

export interface ActivityBinding {sessionId:string;generation:number}
export interface ActivityObserver {poll():TerminalActivitySnapshot;invalidate():void;retire():void;cleanup():void}
export interface PreparedTerminalLaunch {openCodePlugin?:string;args:string[];activity?:ActivityObserver;activitySnapshot?:TerminalActivitySnapshot;directory?:string}
interface Options {provider:TerminalProvider;version:string;help?:string;command:string;args:string[];root:string;binding:ActivityBinding;runtime?:string;resumeSessionId?:string;platform?:NodeJS.Platform}
const MAX_FILE=4096,MAX_PENDING=64;
const claudeEvents=['SessionStart','UserPromptSubmit','PermissionRequest','Notification','Stop','StopFailure'];
const codexEvents=['SessionStart','UserPromptSubmit','PermissionRequest','Stop','Interrupt'];
function bounded(file:string,max:number):string {
 const fd=openSync(file,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
 try{const st=fstatSync(fd);if(!st.isFile()||st.nlink!==1||st.size>max)throw Error('Unsafe observation file');const b=Buffer.alloc(max+1);const n=readSync(fd,b,0,b.length,0);if(n>max)throw Error('Observation too large');return b.subarray(0,n).toString('utf8');}finally{closeSync(fd);}
}
/** Only native, absolute, non-project runtime candidates; never which/node from provider PATH.
 * The sole non-Node exception is the exact already-running main executable, not a renderer path. */
export function trustedRuntime(candidate:string):{path:string;sha256:string}|undefined {
 try{
  if(!isAbsolute(candidate))return;
  const file=realpathSync(candidate);
  if(mainElectronIdentity&&file===mainElectronIdentity.runtime.path){
   const current=nativeFingerprint(file,true);return current?.sha256===mainElectronIdentity.runtime.sha256?current:undefined;
  }
  if(!/^node(?:\.exe)?$/.test(basename(file)))return;
  return nativeFingerprint(file);
 }catch{return;}
}
function nativeFingerprint(file:string,currentApp=false):{path:string;sha256:string}|undefined {
 try{
  const uid=process.getuid?.();
  for(let path=file;;path=dirname(path)){
   const st=lstatSync(path);if(st.isSymbolicLink()||(st.mode&0o002)||((!currentApp||path===file)&&(st.mode&0o020))||(st.uid!==0&&st.uid!==uid))return;
   if(path===dirname(path))break;
  }
  const fd=openSync(file,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);try{
   const st=fstatSync(fd);if(!st.isFile()||st.nlink!==1||st.size>256*1024*1024||!(st.mode&0o111))return;
   // A trusted native runtime is not a PATH script merely renamed node.
   const header=Buffer.alloc(4);if(readSync(fd,header,0,4,0)!==4)return;
   if(!['7f454c46','cffaedfe','cefaedfe','feedfacf','feedface','cafebabe','bebafeca'].includes(header.toString('hex')))return;
   const hash=createHash('sha256'),buffer=Buffer.alloc(64*1024);let n;while((n=readSync(fd,buffer,0,buffer.length,null))>0)hash.update(buffer.subarray(0,n));
   return {path:file,sha256:hash.digest('hex')};
  }finally{closeSync(fd);}
 }catch{return;}
}
interface Runtime {path:string;sha256:string;electron?:boolean;fuseFile?:string;fuseHash?:string}
/** Pin only the main process's own installation at module load. Standard macOS
 * /Applications may be group-writable: that is not authority to select another
 * runtime. Exact native, singly linked, owned, non-group/world-writable files are
 * pinned before renderer Start. External Node keeps the all-ancestor rule.
 * No subprocess/capability probe runs here. */
const mainElectronIdentity=(()=>{
 if(!process.versions.electron||process.platform==='win32')return;
 try{
  const runtime=nativeFingerprint(realpathSync(process.execPath),true);if(!runtime)return;
  const fuseFile=realpathSync(process.platform==='darwin'?join(dirname(runtime.path),'..','Frameworks','Electron Framework.framework','Electron Framework'):runtime.path);
  const fuse=nativeFingerprint(fuseFile,true);if(!fuse)return;
  return {runtime,fuse};
 }catch{return;}
})();
/** Read the fuse before spawning: a disabled/unknown fuse must never start a GUI/app loop. */
function runAsNodeEnabled(file:string):boolean {
 const sentinel=Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX');
 const fd=openSync(file,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
 try{
  const st=fstatSync(fd);if(!st.isFile()||st.nlink!==1||st.size>256*1024*1024)return false;
  const buffer=Buffer.alloc(64*1024);let tail=Buffer.alloc(0),n,count=0;
  while((n=readSync(fd,buffer,0,buffer.length,null))>0){
   const part=Buffer.concat([tail,buffer.subarray(0,n)]);let start=0,index;
   while((index=part.indexOf(sentinel,start))>=0){
    const at=index+sentinel.length;
    if(at+3>part.length)break;
    if(part[at]!==1||part[at+1]<1||part[at+2]!==49)return false;
    count++;start=at+3;
   }
   // Retain any split sentinel/header, without counting a complete one twice.
   tail=part.subarray(Math.max(start,part.length-sentinel.length-2));
  }
  return count>0;
 }finally{closeSync(fd);}
}
async function currentElectronRuntime():Promise<Runtime|undefined>{
 if(!mainElectronIdentity)return;
 try{
  const runtime=trustedRuntime(process.execPath);if(!runtime)return;
  const fuseFile=mainElectronIdentity.fuse.path;
  const fuse=nativeFingerprint(fuseFile,true);if(!fuse||fuse.sha256!==mainElectronIdentity.fuse.sha256||!runAsNodeEnabled(fuseFile))return;
  // Fixed harmless program, bounded output/deadline, no provider/model, no app entrypoint.
  // Preserve only the current main's Linux loader scope for Linux distributions needing it.
  const env:NodeJS.ProcessEnv={ELECTRON_RUN_AS_NODE:'1',...(process.platform==='linux'&&process.env.LD_LIBRARY_PATH?{LD_LIBRARY_PATH:process.env.LD_LIBRARY_PATH}:{})};
  const result=await promisify(execFile)(runtime.path,['-e','process.stdout.write("rift-observer-node:"+process.versions.electron)'],{env,cwd:dirname(runtime.path),timeout:1500,maxBuffer:1024,windowsHide:true});
  if(result.stdout!==`rift-observer-node:${process.versions.electron}`||result.stderr)return;
  return {...runtime,electron:true,fuseFile,fuseHash:fuse.sha256};
 }catch{return;}
}
async function runtimePath(explicit?:string):Promise<Runtime|undefined>{
 if(!explicit){const self=await currentElectronRuntime();if(self)return self;}
 const candidates=explicit?[explicit]:[...(!process.versions.electron?[process.execPath]:[]),'/usr/bin/node','/usr/local/bin/node','/opt/homebrew/bin/node'];
 for(const path of candidates){
  // Never invoke the current Electron as plain Node without the fuse/capability gate.
  if(process.versions.electron&&realpathSyncSafe(path)===realpathSyncSafe(process.execPath)){const self=await currentElectronRuntime();if(self)return self;continue;}
  const runtime=trustedRuntime(path);if(runtime)return runtime;
 }
 return undefined;
}
function realpathSyncSafe(path:string){try{return realpathSync(path);}catch{return undefined;}}
/** Check the advertised additive settings input, not a release number or binary strings.
 * Help does NOT advertise/validate individual hook schemas. Those use the documented
 * command-hook contract best-effort; only scoped runtime callbacks observe activity.
 */
function claudeSettingsAdvertised(help?:string):boolean {
 if(!help||Buffer.byteLength(help)>1024*1024)return false;
 const entry=help.match(/(?:^|\n)[ \t]*--settings[ \t]+<file-or-json>[ \t]+([^]*?)(?=\n[ \t]*--|\n\S|$)/)?.[1];
 return !!entry&&/Settings file or JSON string to load\s+more settings from/.test(entry);
}
/** No provider process here. Missing advertisement/trust keeps ordinary CLI argv. */
export async function prepareActivityLaunch(options:Options):Promise<PreparedTerminalLaunch>{
 const {provider,version,command,args,root,binding,resumeSessionId}=options;
 const unavailable=(reason:TerminalActivitySnapshot['reason']):PreparedTerminalLaunch=>({args,activitySnapshot:{revision:0,runId:'',status:'unknown',reason}});
 if((options.platform??process.platform)==='win32'||/\.(cmd|bat)$/i.test(command)||provider==='opencode'||!(provider==='claude'?claudeSettingsAdvertised(options.help):version==='0.175.0'))return unavailable('settings-unsupported');
 const runtime=await runtimePath(options.runtime);if(!runtime)return unavailable('no-observer-runtime');
 let directory:string|undefined;
 try{
  directory=mkdtempSync(join(realpathSync(tmpdir()),'rift-activity-')); // mkdtemp is exclusive, mode 0700.
  const helper=join(directory,'observer.cjs'),bindingFile=join(directory,'binding.json'),settings=join(directory,'settings.json');
  // Public hooks reference: additive command hooks in a launch-private settings layer.
  // MessageDisplay is optional best-effort, NOT prevalidated by --help. Unknown or
  // policy-denied callbacks leave observation unknown; payloads remain informational.
  const events=provider==='claude'?[...claudeEvents,'MessageDisplay']:codexEvents;
  const secret=randomBytes(32).toString('hex');
  writeFileSync(helper,helperSource,{flag:'wx',mode:0o600});
  writeFileSync(bindingFile,JSON.stringify({provider,root,id:binding.sessionId,generation:binding.generation,secret,events}),{flag:'wx',mode:0o600});
  // Exec-form env is an OS-owned fixed utility, not PATH lookup or shell interpolation.
  // Remove inherited Node preload injection; Electron mode is local to the callback only.
  const callback=runtime.electron?{command:'/usr/bin/env',args:['-u','NODE_OPTIONS','-u','NODE_PATH','ELECTRON_RUN_AS_NODE=1',runtime.path,helper,bindingFile]}:{command:runtime.path,args:[helper,bindingFile]};
  let preparedArgs:string[];
  if(provider==='claude'){
   const hooks=Object.fromEntries(events.map(event=>[event,[{hooks:[{type:'command',...callback,timeout:1}]}]]));
   writeFileSync(settings,JSON.stringify({hooks}),{flag:'wx',mode:0o600});
   preparedArgs=[...args,'--settings',settings];
  }else{
   // Add a session layer, not notify/state/trusted_hash or a replacement config file.
   // Codex's existing hook trust/managed-only restrictions still decide whether these execute.
   const quote=(s:string)=>`'${s.replaceAll("'",`'"'"'`)}'`;
   const command=[callback.command,...callback.args].map(quote).join(' ');
   const value=`[{hooks=[{type="command",command=${JSON.stringify(command)},timeout=1,onFailure="continue"}]}]`;
   preparedArgs=[...args,...events.flatMap(event=>['-c',`hooks.${event}=${value}`])];
  }
  // Fingerprint the materialized helper and native runtime again before returning launch authority.
  if(createHash('sha256').update(bounded(helper,16384)).digest('hex')!==createHash('sha256').update(helperSource).digest('hex')||trustedRuntime(runtime.path)?.sha256!==runtime.sha256||(runtime.fuseFile&&nativeFingerprint(runtime.fuseFile,true)?.sha256!==runtime.fuseHash))throw Error('Observer trust changed');
  const observer=new MailboxObserver(directory,secret,root,binding,provider,resumeSessionId);
  return {args:preparedArgs,activity:observer,directory};
 }catch{if(directory)try{rmSync(directory,{recursive:true,force:true});}catch{}return unavailable('observer-setup-failed');}
}

class MailboxObserver implements ActivityObserver {
 private retired=false;private sequence=0;private revision=0;private conversation='';private turn='';private run=0;private ambiguous=false;
 private seenTurns=new Set<string>();private displayTurn='';private displayIndexes=new Map<string,number>();private snapshot:TerminalActivitySnapshot={revision:0,runId:'',status:'unknown',reason:'waiting-hook'};
 constructor(private directory:string,private secret:string,private root:string,private binding:ActivityBinding,private provider:TerminalProvider,private resumed?:string){}
 private transition(status:TerminalActivitySnapshot['status'],reason:TerminalActivitySnapshot['reason']){
  this.snapshot={revision:++this.revision,runId:String(this.run),status,reason};
 }
 private unavailable(){if(this.snapshot.status!=='unknown'||this.snapshot.reason!=='correlation-lost')this.transition('unknown','correlation-lost');this.ambiguous=true;}
 poll():TerminalActivitySnapshot{
  if(this.retired)return {revision:this.revision,runId:'',status:'unknown',reason:'observer-unavailable'};
  try{
   if(existsSync(join(this.directory,'lost'))){this.unavailable();return {...this.snapshot};}
   const names=readdirSync(this.directory).filter(n=>/^e-\d+\.json$/.test(n));if(names.length>MAX_PENDING){this.unavailable();return {...this.snapshot};}
   for(const name of names.sort((a,b)=>Number(a.slice(2,-5))-Number(b.slice(2,-5)))){
    let envelope;try{envelope=JSON.parse(bounded(join(this.directory,name),MAX_FILE));}finally{try{unlinkSync(join(this.directory,name));}catch{}}
    if(typeof envelope.body!=='string'||typeof envelope.mac!=='string'||!/^[a-f0-9]{64}$/.test(envelope.mac))continue;
    const expected=createHmac('sha256',this.secret).update(envelope.body).digest();if(!timingSafeEqual(expected,Buffer.from(envelope.mac,'hex')))continue;
    const e=JSON.parse(envelope.body);
    if(e.binding!==this.binding.sessionId||e.generation!==this.binding.generation||e.root!==this.root||!Number.isSafeInteger(e.sequence)||e.sequence<=this.sequence)continue;
    if(e.sequence!==this.sequence+1){this.unavailable();return {...this.snapshot};}this.sequence=e.sequence;
    this.consume(e);
   }
  }catch{this.unavailable();}
  return {...this.snapshot};
 }
 private consume(e:{event:string;session:string;turn?:string;source?:string;notification?:string;displayTurn?:string;displayId?:string;displayIndex?:number;displayFinal?:boolean}){
  // A scoped authenticated callback proves transport only, even without SessionStart.
  if(this.snapshot.reason==='waiting-hook')this.transition('unknown','callback-received');
  if(e.event==='SessionStart'){
   // Never guess the visible conversation from a working event. A private launch SessionStart owns it.
   if(this.resumed&&e.session!==this.resumed)return;
   if(this.conversation&&this.conversation!==e.session){this.unavailable();return;}
   this.conversation=e.session;return;
  }
  if(!this.conversation||e.session!==this.conversation)return;
  // A lost correlation recovers at the next sequenced submission in the same conversation.
  if(this.ambiguous){if(e.event!=='UserPromptSubmit')return;this.ambiguous=false;this.turn='';}
  if(e.event==='UserPromptSubmit'){
   if(this.provider==='claude'){
    // Claude has no documented turn ID, but mailbox events are strictly sequenced: a submission after the
    // previous turn settled starts a new turn. One arriving mid-turn (queued prompt) keeps the turn working.
    if(this.run>0&&this.turn&&this.snapshot.status==='working'){this.transition('working',this.snapshot.reason);return;}
    this.turn=String(++this.run);this.displayTurn='';this.displayIndexes.clear();
   }else{
    if(!e.turn||this.seenTurns.has(e.turn))return;
    if(this.seenTurns.size>=256){this.unavailable();return;}this.seenTurns.add(e.turn);this.turn=e.turn;this.run++;this.displayTurn='';this.displayIndexes.clear();
   }
   this.transition('working','request-submitted');return;
  }
  if(!this.turn||(this.provider==='codex'&&e.turn!==this.turn))return;
  if(this.snapshot.status==='cancelled'||this.snapshot.status==='error')return;
  switch(e.event){
   case 'MessageDisplay':{
    if(this.snapshot.status==='response-observed')return;
    if(!e.displayTurn||!e.displayId||!Number.isSafeInteger(e.displayIndex)||typeof e.displayFinal!=='boolean')return;
    if(this.displayTurn&&this.displayTurn!==e.displayTurn){this.unavailable();return;}
    this.displayTurn=e.displayTurn;
    const previous=this.displayIndexes.get(e.displayId)??-1;
    if((e.displayIndex as number)<=previous)return;
    if(e.displayIndex!==previous+1||this.displayIndexes.size>=256){this.unavailable();return;}
    this.displayIndexes.set(e.displayId,e.displayIndex!);
    // A completed display segment is not the end of the turn: the turn keeps working until Stop.
    this.transition('working','response-stream-observed');break;
   }
   case 'PermissionRequest':this.transition('waiting','approval-request-observed');break;
   case 'Notification':if(this.snapshot.status==='response-observed'&&e.notification!=='permission_prompt')break;this.transition('waiting',e.notification==='permission_prompt'?'approval-request-observed':'provider-idle-observed');break;
   case 'Stop':this.transition('response-observed','response-stop-observed');break;
   case 'StopFailure':this.transition('error','response-failure-observed');break;
   case 'Interrupt':this.transition('cancelled','interrupted');break;
  }
 }
 invalidate(){this.turn='';this.ambiguous=this.provider==='claude';this.transition('unknown','observer-unavailable');}
 retire(){this.retired=true;this.secret='';}
 cleanup(){this.retire();try{rmSync(this.directory,{recursive:true,force:true});}catch{ /* Observability never blocks terminal cleanup. */ }}
}
