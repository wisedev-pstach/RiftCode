import {Component,ElementRef,EventEmitter,Input,OnDestroy,OnInit,Output,ViewChild,computed,effect,signal,untracked} from '@angular/core';
import type {AgentSession} from '../../shared/contracts';
import type {ReviewChatApi,ReviewChatItem,ReviewChatState} from '../../shared/review-chat';
import {buildTerminalReview,type ReviewContext,type ReviewScope} from '../../shared/review-request';
import type {SourceLocation,TerminalProvider,TerminalState} from '../../shared/terminal';
import {renderReviewMarkdown,reviewReference} from './review-markdown';

type ToolItem=Extract<ReviewChatItem,{kind:'tool'}>;
/** What the conversation shows: tool steps in a row are one collapsible group. */
type Block=
 |{kind:'user';key:string;item:Extract<ReviewChatItem,{kind:'user'}>}
 |{kind:'assistant';key:string;item:Extract<ReviewChatItem,{kind:'assistant'}>;html:string}
 |{kind:'notice';key:string;item:Extract<ReviewChatItem,{kind:'notice'}>}
 |{kind:'tools';key:string;items:ToolItem[];summary:string;running:boolean};

const PROVIDERS:Record<TerminalProvider,string>={claude:'Claude Code',opencode:'OpenCode',codex:'Codex'};

/** The Review tab: a read-only reviewer conversation shown as chat, never a terminal. */
@Component({selector:'rift-review-chat',standalone:true,templateUrl:'./review-chat.component.html',host:{role:'region','[attr.aria-label]':'chatApi ? "Feature context chat" : "Code review workbench"'},styles:[`
:host{position:relative;display:flex;flex-direction:column;min-width:0;min-height:0;overflow:hidden}
:host([hidden]){display:none}
.context-chat-intro{max-width:680px;margin:12px auto;color:var(--ws-muted)}
.context-provider{max-width:9rem;padding:4px 8px}
.rc-use-context{border-color:var(--ws-line);color:var(--ws-text)}
.rc-use-context:disabled{opacity:.55;cursor:default}
`]})
export class ReviewChatComponent implements OnInit,OnDestroy{
 @Input() reviewContext:ReviewContext|null=null;
 @Input() prepareReviewContext:(()=>ReviewContext)|undefined;
 readonly root=signal('');readonly paths=signal<string[]>([]);
 readonly noteCount=signal(0);readonly selectedNoteCount=signal(0);readonly hasSelection=signal(false);
 @Input('root') set rootInput(value:string){this.root.set(value);}
 @Input('paths') set pathsInput(value:string[]){this.paths.set(value);}
 @Input('noteCount') set noteCountInput(value:number){this.noteCount.set(value);}
 @Input('selectedNoteCount') set selectedNoteCountInput(value:number){this.selectedNoteCount.set(value);}
 @Input('hasSelection') set hasSelectionInput(value:boolean){this.hasSelection.set(value);}
 @Input() dark=true;
 @Input() chatApi?:ReviewChatApi;
 @Input() initialMessage='';
 @Input() initialProvider?:TerminalProvider;
 @Input() attaching=false;
 @Output() readonly useAsContext=new EventEmitter<string>();
 @Output() readonly prProposals=new EventEmitter<string>();
 @Output() readonly notes=new EventEmitter<void>();
 @Output() readonly navigate=new EventEmitter<SourceLocation>();
 @Output() readonly back=new EventEmitter<void>();
 @Output() readonly copyNotes=new EventEmitter<void>();
 @Output() readonly insertNotes=new EventEmitter<void>();
 @Output() readonly insertSelection=new EventEmitter<void>();
 @ViewChild('scroller') scroller?:ElementRef<HTMLElement>;
 @ViewChild('composer') composer?:ElementRef<HTMLTextAreaElement>;

 get available():boolean{return !!this.chatApi||!!window.rift?.reviewChatSend;}
 readonly provider=signal<TerminalProvider>('claude');
 readonly choice=signal<'new'|'resume'>('new');
 readonly resumeId=signal('');
 readonly sessions=signal<AgentSession[]>([]);readonly loadingSessions=signal(false);readonly sessionError=signal('');
 readonly settingsOpen=signal(false);
 readonly reviewScope=signal<ReviewScope>('comparison');readonly instructions=signal('');readonly reviewTone=signal<'professional'|'honest'>('professional');
 readonly briefCollapsed=signal(false);
 readonly reviewRuns=signal(0);readonly lastReview=signal('');
 readonly draft=signal('');
 readonly sending=signal(false);
 readonly error=signal('');
 readonly state=signal<ReviewChatState|null>(null);
 readonly now=signal(Date.now());
 readonly openGroups=signal<Set<string>>(new Set());
 readonly openRequests=signal<Set<number>>(new Set());

 readonly working=computed(()=>this.state()?.status==='working');
 readonly items=computed(()=>this.state()?.items??[]);
 readonly started=computed(()=>this.items().length>0);
 readonly activeProvider=computed(()=>this.state()?.provider??this.provider());
 readonly latestContext=computed(()=>{
  if(this.working()||this.sending())return '';
  const items=this.items();
  for(let i=items.length-1;i>=0;i--){
   const item=items[i];
   if(item.kind==='user'||item.kind==='notice')break;
   if(item.kind==='assistant'&&!item.live)return item.text.trim();
  }
  return '';
 });
 readonly contextTurnError=computed(()=>{
  if(this.working()||this.sending())return '';
  const items=this.items();
  for(let i=items.length-1;i>=0;i--){
   const item=items[i];
   if(item.kind==='user')break;
   if(item.kind==='notice'&&item.tone==='error')return item.text;
  }
  return '';
 });
 readonly elapsed=computed(()=>{const at=this.state()?.startedAt;if(!at)return '';const s=Math.max(0,Math.round((this.now()-at)/1000));return s<60?`${s}s`:`${Math.floor(s/60)}m ${s%60}s`;});
 /** The tab rail's activity outline, in the shape terminal sessions report it. */
 readonly starting=computed(()=>this.sending()&&!this.working());
 readonly disconnected=signal(false);
 readonly activitySession=computed<TerminalState|null>(()=>{
  const state=this.state();if(!state?.provider||!state.items.length)return null;
  const turns=state.items.filter(item=>item.kind==='user').length;
  const failed=state.items.at(-1)?.kind==='notice'&&(state.items.at(-1) as {tone:string}).tone==='error';
  return {id:'review-chat',provider:state.provider,mode:'review',cwd:state.cwd??'',status:'running',
   activity:{revision:state.revision,runId:`turn-${turns}`,status:state.status==='working'?'working':failed?'error':'response-observed',reason:state.status==='working'?'response-stream-observed':failed?'response-failure-observed':'response-stop-observed'}};
 });
 private htmlCache=new Map<string,string>();
 readonly blocks=computed<Block[]>(()=>{
  const out:Block[]=[];const paths=this.paths(),root=this.root();
  for(const item of this.items()){
   if(this.chatApi&&(item.kind==='tool'||item.kind==='notice'))continue;
   if(item.kind==='tool'){
    const last=out.at(-1);
    if(last?.kind==='tools'){last.items.push(item);continue;}
    out.push({kind:'tools',key:`t${item.id}`,items:[item],summary:'',running:false});continue;
   }
   if(item.kind==='assistant'){
    const cacheKey=`${item.id}:${item.text.length}:${paths.length}`;
    let html=this.htmlCache.get(cacheKey);
    if(html===undefined){html=renderReviewMarkdown(item.text,paths,root);if(!item.live)this.htmlCache.set(cacheKey,html);}
    out.push({kind:'assistant',key:`a${item.id}`,item,html});continue;
   }
   out.push(item.kind==='user'?{kind:'user',key:`u${item.id}`,item}:{kind:'notice',key:`n${item.id}`,item});
  }
  for(const block of out)if(block.kind==='tools'){block.summary=toolSummary(block.items);block.running=block.items.some(item=>item.status==='running');}
  return out;
 });

 private revision=-1;private timer?:ReturnType<typeof setTimeout>;private clock?:ReturnType<typeof setInterval>;private destroyed=false;private previousRoot='';
 private stick=true;

 constructor(){
  effect(()=>{const root=this.root();untracked(()=>{if(this.previousRoot&&root!==this.previousRoot){this.revision=-1;this.state.set(null);this.reviewRuns.set(0);this.lastReview.set('');this.briefCollapsed.set(false);this.draft.set('');this.error.set('');void this.poll();}this.previousRoot=root;});});
  effect(()=>{this.provider();const choice=this.choice();untracked(()=>{this.resumeId.set('');this.sessions.set([]);this.sessionError.set('');if(choice==='resume')void this.loadSessions();});});
  effect(()=>{this.items();untracked(()=>queueMicrotask(()=>this.followBottom()));});
 }
 ngOnInit():void{
  if(this.chatApi){if(this.initialProvider)this.provider.set(this.initialProvider);this.draft.set(this.initialMessage);}
  if(this.available)void this.poll();this.clock=setInterval(()=>{if(this.working())this.now.set(Date.now());},1000);
 }
 ngOnDestroy():void{this.destroyed=true;if(this.timer)clearTimeout(this.timer);if(this.clock)clearInterval(this.clock);}

 providerLabel(provider:TerminalProvider=this.activeProvider()):string{return PROVIDERS[provider];}
 scopeLabel():string{return this.reviewScope()==='file'?'Current file':this.reviewScope()==='notes'?'Selected comments':'Complete comparison';}

 private async poll():Promise<void>{
  if(this.timer){clearTimeout(this.timer);this.timer=undefined;}
  if(this.destroyed||!this.available)return;
  const root=this.root();
  try{
   const next=await (this.chatApi?this.chatApi.read(this.revision):window.rift.reviewChatRead(this.revision));
   if(!this.destroyed&&this.root()===root&&next){
    if(this.chatApi&&this.revision===-1&&next.items.length&&this.draft()===this.initialMessage)this.draft.set('');
    this.revision=next.revision;this.state.set(next);if(next.provider)this.provider.set(next.provider);
   }
  }catch(e){if(!this.destroyed&&this.root()===root)this.error.set(message(e));}
  if(!this.destroyed&&(this.working()||this.sending()))this.timer=setTimeout(()=>void this.poll(),120);
 }

 async loadSessions():Promise<void>{
  const provider=this.provider();this.loadingSessions.set(true);this.sessionError.set('');
  try{const sessions=await window.rift.terminalSessions(provider);if(provider===this.provider())this.sessions.set(sessions);}
  catch(e){this.sessionError.set(message(e));}
  finally{this.loadingSessions.set(false);}
 }
 sessionDate(value:number):string{return new Date(value).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});}

 private async send(text:string,title?:string):Promise<boolean>{
  if(!this.available||this.sending()||this.working()||!text.trim())return false;
  if(!this.started()&&this.choice()==='resume'&&!this.resumeId()){this.error.set('Choose a conversation to resume, or switch to New conversation.');return false;}
  this.sending.set(true);this.error.set('');this.stick=true;
  try{
   if(this.chatApi)await this.chatApi.send({provider:this.provider(),text});
   else await window.rift.reviewChatSend({provider:this.provider(),text,...(title?{title}:{}),...(!this.started()&&this.choice()==='resume'?{resume:this.resumeId()}:{})});
   this.settingsOpen.set(false);return true;
  }catch(e){this.error.set(message(e));return false;}
  finally{this.sending.set(false);void this.poll();}
 }

 canRun():boolean{return this.available&&!this.sending()&&!this.working()&&!(this.reviewScope()==='notes'&&!this.selectedNoteCount())&&!(this.reviewScope()==='file'&&!this.reviewContext?.currentPath);}
 async runReview():Promise<void>{
  if(!this.canRun())return;
  let text:string;
  try{text=buildTerminalReview(this.prepareReviewContext?this.prepareReviewContext():this.reviewContext!,this.reviewScope(),this.instructions(),this.reviewTone());}
  catch(e){this.error.set(message(e));return;}
  if(!text.trim())return;
  const files=this.reviewScope()==='comparison'?this.reviewContext?.files.length??0:0;
  const title=`${this.scopeLabel()}${files?` · ${files} ${files===1?'file':'files'}`:''} · ${this.reviewTone()==='honest'?'Honest':'Professional'}`;
  if(await this.send(text,title)){this.reviewRuns.update(n=>n+1);this.lastReview.set(text);this.briefCollapsed.set(true);}
 }
 async sendDraft():Promise<void>{const text=this.draft();if(await this.send(text))this.draft.update(current=>current===text?'':current);}
 composerKey(event:KeyboardEvent):void{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();void this.sendDraft();}}
 async stop():Promise<void>{try{await (this.chatApi?this.chatApi.stop():window.rift.reviewChatStop());}catch(e){this.error.set(message(e));}void this.poll();}
 async newConversation():Promise<void>{
  if(this.working())return;
  try{await (this.chatApi?this.chatApi.reset():window.rift.reviewChatReset());}catch(e){this.error.set(message(e));}
  this.revision=-1;this.reviewRuns.set(0);this.lastReview.set('');this.briefCollapsed.set(false);this.openGroups.set(new Set());void this.poll();
 }

 /** Adds context to the composer; nothing is sent until the user does. */
 async insert(text:string):Promise<void>{
  if(!text)return;
  this.draft.update(current=>current.trim()?`${current.replace(/\s+$/,'')}\n\n${text}`:text);
  queueMicrotask(()=>{const el=this.composer?.nativeElement;if(el){el.focus();el.selectionStart=el.selectionEnd=el.value.length;el.scrollTop=el.scrollHeight;}});
 }
 /** Everything the reviewer wrote, for PR comment proposals. */
 transcript():string{return this.items().filter(item=>item.kind==='assistant').map(item=>(item as {text:string}).text).join('\n\n');}

 toggleGroup(key:string):void{this.openGroups.update(set=>{const next=new Set(set);next.has(key)?next.delete(key):next.add(key);return next;});}
 toggleRequest(id:number):void{this.openRequests.update(set=>{const next=new Set(set);next.has(id)?next.delete(id):next.add(id);return next;});}
 articleClick(event:MouseEvent):void{const ref=reviewReference(event.target);if(ref)this.navigate.emit({path:ref.path,line:ref.line,column:1});}
 async copy(text:string):Promise<void>{try{await window.rift.copyText(text);}catch(e){this.error.set(message(e));}}
 onScroll():void{const el=this.scroller?.nativeElement;if(el)this.stick=el.scrollHeight-el.scrollTop-el.clientHeight<48;}
 private followBottom():void{const el=this.scroller?.nativeElement;if(el&&this.stick)el.scrollTop=el.scrollHeight;}
 trackBlock(_:number,block:Block):string{return block.key;}
}

function toolSummary(items:ToolItem[]):string{
 const count=(name:string)=>items.filter(item=>item.name===name).length;
 const parts:string[]=[];
 const read=count('Read'),search=count('Search')+count('Find'),run=count('Run');
 if(read)parts.push(`read ${read} ${read===1?'file':'files'}`);
 if(search)parts.push(`searched ${search} ${search===1?'time':'times'}`);
 if(run)parts.push(`ran ${run} ${run===1?'command':'commands'}`);
 const other=items.length-read-search-run;if(other)parts.push(`${other} other ${other===1?'step':'steps'}`);
 const text=parts.join(', ');return text.charAt(0).toUpperCase()+text.slice(1);
}
function message(e:unknown):string{return e instanceof Error?e.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/,''):String(e);}
