import {realpath,stat} from 'node:fs/promises';
import {spawnOwned} from '../remote-context/process-lifecycle';
import {ChatLog} from './events';
import {REVIEW_GIT_TOOLS,type ReviewChatSend,type ReviewChatState} from '../../shared/review-chat';
import {assertTerminalProvider,validResumeSessionId,type TerminalProvider} from '../../shared/terminal';
import type {AgentSession} from '../../shared/contracts';

const MAX_INPUT=8*1024*1024;
const DISPLAY_INPUT=64*1024;

export interface ReviewChatDeps {
 resolveCommand:(provider:TerminalProvider)=>Promise<string|null>;
 sessions:(root:string,provider:TerminalProvider)=>Promise<AgentSession[]>;
 environment:()=>Record<string,string>;
 /** Bounded `--help` text, to use only flags this CLI advertises. */
 help:(command:string,root:string)=>Promise<string>;
 spawn?:typeof spawnOwned;
}

/** Arguments for one read-only review turn; the prompt always goes through stdin. */
export function reviewTurnArgs(provider:TerminalProvider,conversation:string|null,options:{permissionPrompts?:boolean;partial?:boolean}={}):string[]{
 assertTerminalProvider(provider);
 if(conversation!==null&&!validResumeSessionId(provider,conversation))throw new Error('Invalid provider session ID.');
 if(provider==='claude')return ['-p','--output-format','stream-json','--verbose',...(options.partial===false?[]:['--include-partial-messages']),'--permission-mode','plan',...(options.permissionPrompts===false?[]:['--permission-prompts','none']),'--allowedTools',REVIEW_GIT_TOOLS.map(command=>`Bash(${command}:*)`).join(','),...(conversation?['--resume',conversation]:[])];
 if(provider==='codex')return conversation
  ?['exec','resume',conversation,'--json','-c','sandbox_mode=read-only','-c','approval_policy=never','-']
  :['exec','--json','--sandbox','read-only','-c','approval_policy=never','-'];
 return ['run','--agent','plan','--format','json',...(conversation?['--session',conversation]:[])];
}

/** Windows npm launchers (.cmd) start only through cmd.exe: every part is quoted and checked. */
export function reviewLaunch(command:string,args:string[],platform=process.platform):{file:string;args:string[];verbatim:boolean}{
 if(platform==='win32'&&/\.(cmd|bat)$/i.test(command)){
  if([command,...args].some(part=>/["%!^\r\n]/.test(part)))throw new Error('Unsafe Windows CLI launcher. Install a native executable instead.');
  return {file:`${process.env.SystemRoot||'C:\\Windows'}\\System32\\cmd.exe`,args:['/d','/v:off','/s','/c',`"${[command,...args].map(part=>`"${part}"`).join(' ')}"`],verbatim:true};
 }
 return {file:command,args,verbatim:false};
}

/** The Review tab's conversation: one read-only provider process per turn, rendered as chat. */
export class ReviewChatService {
 private log=new ChatLog('',()=>this.changed());
 private state:ReviewChatState={revision:0,provider:null,conversation:null,status:'idle',startedAt:null,cwd:null,items:[]};
 private owned:ReturnType<typeof spawnOwned>|null=null;
 private generation=0;
 private helps=new Map<string,string>();
 constructor(private readonly deps:ReviewChatDeps){}

 private changed(){this.state.revision++;}
 isWorking():boolean{return this.state.status==='working';}
 read(revision:number):ReviewChatState|null{
  if(!Number.isSafeInteger(revision))throw new Error('Invalid revision.');
  if(revision===this.state.revision)return null;
  return {...this.state,conversation:this.log.conversation??this.state.conversation,items:this.log.items.map(item=>({...item}))};
 }

 async send(root:string,input:ReviewChatSend,options:{instructions?:string;assertCurrent?:()=>void}={}):Promise<void>{
  const {provider,text}=input;
  assertTerminalProvider(provider);
  if(typeof text!=='string'||!text.trim())throw new Error('Message is empty. Nothing sent.');
  if(Buffer.byteLength(text,'utf8')>MAX_INPUT)throw new Error('Review request exceeds 8 MiB. Nothing sent; reduce context or split the review.');
  if(this.state.status==='working')throw new Error('The reviewer is still working. Wait or stop it first.');
  const cwd=await realpath(root);if(!(await stat(cwd)).isDirectory())throw new Error('Repository unavailable.');
  options.assertCurrent?.();
  if(this.state.cwd&&this.state.cwd!==cwd)this.reset();
  if(this.state.provider&&this.state.provider!==provider&&this.log.items.length)throw new Error('Start a new conversation to switch provider.');
  let conversation=this.log.conversation;
  if(!conversation&&input.resume!==undefined){
   if(!validResumeSessionId(provider,input.resume))throw new Error('Invalid provider session ID.');
   const sessions=await this.deps.sessions(cwd,provider);
   if(!sessions.some(session=>session.id===input.resume))throw new Error('Session does not belong to this repository and provider.');
   options.assertCurrent?.();
   conversation=input.resume;this.log.conversation=conversation;
  }
  const command=await this.deps.resolveCommand(provider);
  if(!command)throw new Error(`${provider} is not installed or is not on PATH. Install and sign in to it in your terminal first.`);
  let help='';
  if(provider==='claude'){help=this.helps.get(command)??await this.deps.help(command,cwd).catch(()=>'');this.helps.set(command,help);}
  const advertised=(flag:string)=>!help||help.includes(flag);
  const args=reviewTurnArgs(provider,conversation,{permissionPrompts:advertised('--permission-prompts'),partial:advertised('--include-partial-messages')});
  const launch=reviewLaunch(command,args);

  options.assertCurrent?.();
  const generation=++this.generation;
  this.log.root=cwd;
  this.state={...this.state,provider,cwd,status:'working',startedAt:Date.now()};
  this.log.push({kind:'user',text:text.length>DISPLAY_INPUT?text.slice(0,DISPLAY_INPUT)+'\n…':text,...(input.title?{title:input.title}:{})});
  this.log.beginTurn();this.changed();

  const owned=(this.deps.spawn??spawnOwned)(launch.file,launch.args,{cwd,env:this.deps.environment(),stdio:['pipe','pipe','pipe'],windowsVerbatimArguments:launch.verbatim});
  this.owned=owned;const child=owned.child;
  let buffer='',diagnostic='';
  child.stdout!.on('data',(data:Buffer)=>{
   if(generation!==this.generation)return;
   buffer+=data.toString('utf8');let index;
   while((index=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,index).trim();buffer=buffer.slice(index+1);if(line)this.log.event(provider,line);}
   if(buffer.length>16*1024*1024)buffer='';
  });
  child.stderr!.on('data',(data:Buffer)=>{if(diagnostic.length<32000)diagnostic+=data.toString('utf8');});
  child.stdin!.on('error',()=>{});
  const end=(code:number|null)=>{
   if(generation!==this.generation)return;
   if(buffer.trim())this.log.event(provider,buffer.trim());buffer='';
   if(!this.log.finished||code!==0&&!this.log.failed){
    const signedOut=/not logged in|authentication|login required|please log in|invalid api key|unauthorized|token has expired/i.test(diagnostic);
    if(!this.log.failed)this.log.push({kind:'notice',tone:'error',text:signedOut?`${provider==='claude'?'Claude Code':provider==='codex'?'Codex':'OpenCode'} needs you to sign in. Run it once in your terminal, then send again.`:'The reviewer stopped before finishing. Send again to continue.'});
    this.log.failed=true;
   }
   this.log.closeTurn();this.owned=null;
   this.state={...this.state,status:'idle',startedAt:null};this.changed();
   void owned.close();
  };
  child.once('error',()=>{if(generation!==this.generation)return;this.log.push({kind:'notice',tone:'error',text:'Could not start the provider CLI. Check its installation.'});this.log.failed=true;end(1);});
  child.once('exit',code=>{const finish=()=>end(code);if(child.stdout!.readableEnded)finish();else{const timer=setTimeout(finish,300);child.stdout!.once('end',()=>{clearTimeout(timer);finish();});}});
  child.stdin!.end(options.instructions?`${options.instructions}\n\n${text}`:text);
  this.changed();
 }

 /** Stops the running turn; the conversation stays and the next message continues it. */
 stop():void{
  if(this.state.status!=='working')return;
  this.generation++;const owned=this.owned;this.owned=null;void owned?.close();
  this.log.failed=true;this.log.closeTurn();this.log.push({kind:'notice',tone:'info',text:'Stopped. Send a message to continue the conversation.'});
  this.state={...this.state,status:'idle',startedAt:null};this.changed();
 }

 /** Forgets the conversation (new conversation, repository change, renderer gone). */
 reset():void{
  this.generation++;const owned=this.owned;this.owned=null;void owned?.close();
  this.log=new ChatLog('',()=>this.changed());
  this.state={revision:this.state.revision+1,provider:null,conversation:null,status:'idle',startedAt:null,cwd:null,items:[]};
 }
}
