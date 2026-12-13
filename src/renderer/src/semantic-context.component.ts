import {ContextFileViewComponent} from './context-file-view.component';
import {Component,ChangeDetectionStrategy,Input,Output,EventEmitter,signal,computed,effect,untracked,OnDestroy} from '@angular/core';
import type {ContextScope} from '../../shared/context-workspace';
import type {ContextGenerationApi,GenerationPlan,GeneratedContext,GenerationProvider,GenerationState,ContextEvidence,GenerationProgress} from '../../shared/context-generation';
import {renderBriefingMarkdown,briefingReference} from './context-briefing-markdown';
import {validGenerationModel} from '../../shared/context-generation';
import {ContextRoleComponent,ContextClaimComponent} from './context-semantic-parts.component';
@Component({selector:'rift-semantic-context',standalone:true,imports:[ContextRoleComponent,ContextClaimComponent,ContextFileViewComponent],changeDetection:ChangeDetectionStrategy.OnPush,templateUrl:'./semantic-context.component.html',styles:[`
:host{display:block;min-width:0}.activity-peek{position:relative;margin-top:8px}.activity-peek>button{font-size:11px;min-height:26px;padding:3px 7px}.activity-popover{display:none;border:1px solid var(--ws-line);border-radius:5px;padding:10px;margin-top:6px;background:var(--ws-surface);max-height:240px;overflow:auto;font-size:11px}.activity-peek:hover .activity-popover,.activity-peek:focus-within .activity-popover,.activity-popover.pinned{display:block}.activity-peek.dismissed .activity-popover{display:none}.activity-popover ol{padding-left:18px;margin-bottom:0}.analysis-progress{padding:10px 0 12px}.loader{width:12px;height:12px;flex:none;border:2px solid var(--ws-line);border-top-color:var(--ws-accent);border-radius:50%;animation:semantic-loader .8s linear infinite;align-self:center}@keyframes semantic-loader{to{transform:rotate(360deg)}}.progress-heading strong{flex:1}.steps{list-style:none;padding:0;margin:10px 0 8px;display:grid;gap:5px;font-size:12px;color:var(--ws-muted)}.steps li::before{content:'○';display:inline-block;width:16px}.steps li.done{color:inherit}.steps li.done::before{content:'✓';color:var(--ws-accent)}.steps li.current{color:inherit;font-weight:600}.steps li.current::before{content:'●';color:var(--ws-accent)}.indeterminate{height:3px;border-radius:2px;background:var(--ws-line);overflow:hidden;position:relative}.indeterminate span{position:absolute;top:0;bottom:0;width:35%;border-radius:2px;background:var(--ws-accent);animation:semantic-indeterminate 1.4s ease-in-out infinite}@keyframes semantic-indeterminate{from{left:-35%}to{left:100%}}.background-progress{position:sticky;top:0;z-index:1;background:var(--ws-surface,#13171c);padding:8px 0 12px;border-bottom:1px solid var(--ws-line);margin-bottom:12px}.background-progress progress{display:block;width:100%;height:5px;margin:8px 0 4px;accent-color:var(--ws-accent)}.background-progress p{font-size:11px;margin:0}.loader.paused{animation:none;border-top-color:var(--ws-line)}.setup{padding:4px 0 14px}.create-context{width:100%;min-height:36px;font-weight:600;margin-bottom:10px}.link-button{border:0;padding:0;background:none;color:var(--ws-accent);cursor:pointer;text-decoration:underline}.file-actions{display:flex;gap:10px;align-items:center;margin-top:14px}.file-actions .muted{font-size:11px}.quick-note{font-size:11px;margin:0 0 8px}.progress-heading{display:flex;justify-content:space-between;gap:10px;align-items:center}.progress-heading strong{font-size:12px;font-weight:500}.analysis-progress progress{display:block;width:100%;height:4px;margin:10px 0 7px;accent-color:var(--ws-accent)}.progress-counts{font-size:11px;color:var(--ws-muted)}.analysis-progress .progress-note{font-size:11px;margin:6px 0 0;line-height:1.5}@media(prefers-reduced-motion:reduce){.analysis-progress *{animation:none!important;transition:none!important}}.configuration{display:grid;grid-template-columns:minmax(110px,1fr) minmax(140px,1.4fr);gap:8px}.configuration label{margin:4px 0}.analysis-controls{border-bottom:1px solid var(--ws-line);padding-bottom:12px;margin-bottom:16px}.analysis-controls .actions{margin:8px 0}.disclosure{font-size:11px;color:var(--ws-muted);line-height:1.5}*{box-sizing:border-box}h2{font-size:16px;line-height:1.4;margin:4px 0 10px;font-weight:600}h3{font-size:11px;letter-spacing:.03em;color:var(--ws-muted);margin:20px 0 6px;font-weight:600}p{line-height:1.65;margin:8px 0;overflow-wrap:anywhere}.muted,.provenance{color:var(--ws-muted);font-size:11px}.provenance{line-height:1.7}.setup{padding:8px 0 18px}.setup-icon{width:28px;height:28px;color:var(--ws-accent);margin-bottom:14px}.actions{display:flex;gap:7px;flex-wrap:wrap;margin:14px 0}button,select,input[type=text]{font:inherit;color:inherit;background:var(--ws-surface);border:1px solid var(--ws-line);border-radius:4px;padding:7px 9px;min-height:30px;cursor:pointer}button:hover{background:var(--ws-hover)}button:focus-visible,select:focus-visible,input:focus-visible{outline:2px solid var(--ws-accent);outline-offset:2px}button:disabled{opacity:.45;cursor:default}.primary{border-color:var(--ws-accent)}label{display:block;margin:12px 0;line-height:1.6}label select,label input[type=text]{display:block;margin-top:5px;width:100%}label input[type=text]{margin-right:0;cursor:text}input{margin-right:7px}.consent{border-top:1px solid var(--ws-line);padding-top:16px}.notice{border-left:2px solid var(--ws-accent);padding:7px 10px;background:var(--ws-hover);font-size:11px}details{border-bottom:1px solid var(--ws-line);padding:10px 0}summary{cursor:pointer;line-height:1.6;min-height:28px}ul,ol{padding-left:20px}li{line-height:1.6;overflow-wrap:anywhere}.file-title{display:flex;align-items:center;gap:7px;flex-wrap:wrap}.file-title button{min-width:0;overflow-wrap:anywhere;text-align:left;border:0;padding-left:0}.path{font-size:11px;color:var(--ws-muted);overflow-wrap:anywhere}.preview{border-left:2px solid var(--ws-accent);padding-left:12px}.order-row{display:flex;gap:6px;align-items:center;margin:6px 0}.order-row button{border:0;text-align:left;overflow-wrap:anywhere}.unknown{color:var(--ws-muted)}
`]} )
export class SemanticContextComponent implements OnDestroy {
 @Input() set api(value:ContextGenerationApi|undefined){this.apiValue.set(value);}readonly apiValue=signal<ContextGenerationApi|undefined>(undefined);
 @Input() set scope(value:ContextScope|null){this.scopeValue.set(value);}readonly scopeValue=signal<ContextScope|null>(null);
 @Input() set active(value:boolean){this.activeValue.set(value);}readonly activeValue=signal(false);
 @Input() set view(value:'briefing'|'file'){this.viewValue.set(value);}get view(){return this.viewValue();}readonly viewValue=signal<'briefing'|'file'>('briefing');
 @Input() set selectedPath(value:string|null){this.pathValue.set(value);}get selectedPath(){return this.pathValue();}readonly pathValue=signal<string|null>(null);
 readonly autoFiles=signal(true);readonly hasBriefing=computed(()=>!!this.state()?.accepted?.markdown);/** Reference chips in the briefing open that file and line. */briefingClick(event:Event):void{const ref=briefingReference(event.target);if(ref)this.navigate.emit({path:ref.path,line:ref.line});}readonly briefingHtml=computed(()=>renderBriefingMarkdown(this.displayed()?.markdown??''));
 readonly settingsOpen=signal(false);
 readonly selectedAgentFile=computed(()=>this.displayed()?.content.files.find(f=>f.path===this.pathValue())??null);
 readonly backgroundProgress=computed(()=>this.state()?.background??null);
 readonly resumingBackground=signal(false);
 readonly backgroundError=signal('');
 canResumeBackground(){return !!this.apiValue()?.resumeBackground;}
 readonly selectedQuickFile=computed(()=>this.state()?.quickFiles?.find(f=>f.path===this.pathValue())??null);readonly selectedParticipation=computed(()=>this.state()?.participation?.[this.pathValue()??'']??(this.state()?.participation?{usedBy:[],uses:[]}:null));readonly pendingKind=signal<'briefing'|'file'>('briefing');
 readonly pendingPurposeLabel=computed(()=>this.pendingKind()==='file'?'Explaining file…':'Building branch briefing…');readonly checkingCache=signal(false);readonly cacheStale=signal(false);
 private intent=0;private pendingPurpose:'briefing'|'file'|null=null;
 private async fileIntent(){const intent=++this.intent;this.checkingCache.set(false);this.cacheStale.set(false);const active=this.activeValue(),view=this.viewValue(),path=this.pathValue(),enabled=this.autoFiles(),ready=this.hasBriefing();this.provider();this.model();const api=this.apiValue(),scope=this.scopeValue();
  const pending=this.pendingPurpose==='file'?this.pending:null;if(this.pendingPurpose==='file')this.invalidate();
  if(pending)await api?.cancel({requestId:pending}).catch(()=>{});
  if(intent!==this.intent||this.disposed||!active||view!=='file'||!path||!enabled||!ready||!api||!scope)return;
  const matches=(value:GeneratedContext|null|undefined)=>!!value&&value.content.files.some(f=>f.path===path)&&value.provider===this.provider()&&(value.selection.model??'')===this.model()&&value.scope.repositoryToken===scope.repositoryToken&&value.scope.comparisonToken===scope.comparisonToken;
  // Files are explained in the background after the briefing: pick up anything saved since the last load.
  if(!matches(this.state()?.accepted)&&!this.preview()){try{const fresh=await api.load({scope});if(intent!==this.intent||this.disposed)return;this.state.set(fresh);if(fresh.accepted)this.acceptedChange.emit(fresh.accepted);}catch{if(intent!==this.intent||this.disposed)return;}}
  // Saved explanations are kept as they are; only an explicit Recreate replaces one.
  if(matches(this.state()?.accepted))return;
  if(this.state()?.background?.rateLimited&&this.provider()==='codex')return;
  await this.analyse('file');
 }
 toggleAuto(){this.autoFiles.update(v=>!v);}
 @Output() readonly progressChange=new EventEmitter<string>();
 readonly hasSelected=(file:{path:string})=>file.path===this.selectedPath;
 @Input() sources:{id:string;label:string}[]=[];@Input() hasBackground=false;
 @Output() readonly addSources=new EventEmitter<void>();@Output() readonly navigate=new EventEmitter<ContextEvidence>();@Output() readonly acceptedChange=new EventEmitter<GeneratedContext|null>();
 readonly state=signal<GenerationState|null>(null);readonly preview=signal<GeneratedContext|null>(null);readonly plan=signal<GenerationPlan|null>(null);readonly preparing=signal(false);readonly busy=signal(false);readonly error=signal('');readonly provider=signal<GenerationProvider>('claude');readonly model=signal('');
 readonly displayed=computed(()=>this.preview()??this.state()?.accepted??null);readonly providerInfo=computed(()=>this.state()?.providers.find(p=>p.id===this.provider()));
 readonly activityPinned=signal(false);readonly activityDismissed=signal(false);readonly stopped=signal(false);
 readonly nativeProgress=signal<GenerationProgress|null>(null);readonly elapsedSeconds=signal(0);readonly progressUnavailable=signal(false);readonly resultReady=signal(false);
 readonly stage=computed(()=>this.resultReady()?'Results ready':this.stopped()?'Analysis stopped':this.preparing()?'Preparing sources / code':this.nativeProgress()?.phase==='synthesising'?'Building branch briefing':this.nativeProgress()?.phase==='checking'||this.nativeProgress()?.phase==='saving'?'Checking / saving':this.nativeProgress()?.phase==='preparing'?'Preparing sources / code':this.progressUnavailable()?'Analysing · detailed progress unavailable':'Waiting for provider');
 readonly coverage=computed(()=>{const p=this.nativeProgress();return p?`${p.completedCalls} / ${p.totalCalls} provider calls checked · ${p.totalFiles===1?'selected file only':'branch briefing'}`:'';});
 readonly completedSteps=computed(()=>{const p=this.nativeProgress();return p?p.completedCalls+(this.resultReady()?1:0):0;});
 readonly elapsed=computed(()=>{const s=this.elapsedSeconds();return s<60?`${s}s`:`${Math.floor(s/60)}m ${String(s%60).padStart(2,'0')}s`;});
 private timer:ReturnType<typeof setInterval>|null=null;private started=0;
 private stopProgress(){if(this.timer)clearInterval(this.timer);this.timer=null;}
 private startProgress(){this.activityPinned.set(false);this.activityDismissed.set(false);this.stopped.set(false);this.stopProgress();this.started=Date.now();this.elapsedSeconds.set(0);this.nativeProgress.set(null);this.resultReady.set(false);this.progressUnavailable.set(false);this.timer=setInterval(()=>this.elapsedSeconds.set(Math.floor((Date.now()-this.started)/1000)),1000);}
 private async pollProgress(api:ContextGenerationApi,scope:ContextScope,id:string,epoch:number){
  if(!api.progress){this.progressUnavailable.set(true);return;}
  while(!this.disposed&&epoch===this.epoch&&this.pending===id){
   try{const value=await api.progress({scope,requestId:id});if(epoch!==this.epoch||this.pending!==id)return;if(value.requestId===id)this.nativeProgress.set(value);}catch{if(epoch===this.epoch&&this.pending===id)this.progressUnavailable.set(true);return;}
   await new Promise<void>(resolve=>{this.pollResolve=resolve;this.pollTimer=setTimeout(()=>{this.pollTimer=null;this.pollResolve=null;resolve();},800);});
  }
 }
 private pollTimer:ReturnType<typeof setTimeout>|null=null;private pollResolve:(()=>void)|null=null;
 private stopPolling(){if(this.pollTimer)clearTimeout(this.pollTimer);this.pollTimer=null;this.pollResolve?.();this.pollResolve=null;}
 private readonly requestNamespace=crypto.randomUUID();private epoch=0;private acceptedRevision=0;private serial=0;private pending:string|null=null;private disposed=false;
 /** While a quick summary is shown, pick up the agent explanation as soon as the background saves it. */
 private backgroundPollPending=false;
 private readonly backgroundPoll=setInterval(async()=>{
  const api=this.apiValue(),scope=this.scopeValue(),epoch=this.epoch,revision=this.acceptedRevision;
  const state=this.state(),bg=state?.background;
  const waitingForFile=this.viewValue()==='file'&&!this.selectedAgentFile();
  const briefing=this.pendingKind()==='briefing'&&(this.busy()||this.preparing());
  if(this.disposed||this.backgroundPollPending||!api||!scope||!this.activeValue()||briefing||this.preview()||!this.hasBriefing())return;
  if(!(bg?.running||bg&&!state?.participation||!bg||waitingForFile&&!bg.rateLimited))return;
  this.backgroundPollPending=true;
  try{
   const fresh=await api.load({scope});
   if(this.disposed||epoch!==this.epoch||revision!==this.acceptedRevision||this.preview())return;
   this.state.set(fresh);
   if(fresh.accepted)this.acceptedChange.emit(fresh.accepted);
  }catch{/* Keep the last known progress when a poll races a refresh. */}
  finally{this.backgroundPollPending=false;}
 },1000);
 constructor(){try{const last=JSON.parse(localStorage.getItem('rift:context-analysis-selection')??'null');if(last&&['claude','codex','opencode'].includes(last.provider)){this.provider.set(last.provider);if(validGenerationModel(last.model))this.model.set(last.model);}}catch{}effect(()=>{this.activeValue();this.viewValue();this.pathValue();this.autoFiles();this.hasBriefing();this.provider();this.model();this.apiValue();this.scopeValue();untracked(()=>void this.fileIntent());});effect(()=>{
  const bg=this.backgroundProgress();
  this.progressChange.emit(this.preparing()||this.busy()?this.stage():bg?.running&&!bg.rateLimited?`Explaining files · ${bg.done} / ${bg.total}`:'');
 });effect(()=>{const api=this.apiValue(),scope=this.scopeValue();
  // A working-tree refresh issues a new scope while a briefing runs; let the run finish (main keeps it alive) and reload after.
  if(this.pendingPurpose==='briefing'&&api&&api===this.runningApi){this.scopeChanged=true;return;}
  this.invalidate();this.state.set(null);this.preview.set(null);this.plan.set(null);this.error.set('');this.backgroundError.set('');this.acceptedChange.emit(null);if(api&&scope)void this.reload();});}
 private runningApi:ContextGenerationApi|null=null;private scopeChanged=false;
 /** Failures caused by the repository refreshing under a run, not by the agent: worth a quiet retry. */
 private transient(message:string){return /stale|lifetime changed|workspace changed|inputs changed|evidence changed|Preview (?:is stale|unavailable)|consent plan expired|Too many active Context requests/i.test(message);}
 private invalidate(){this.stopped.set(false);this.stopProgress();this.stopPolling();this.resultReady.set(false);this.epoch++;if(this.pending)void this.apiValue()?.cancel({requestId:this.pending}).catch(()=>{});this.pending=null;this.busy.set(false);this.preparing.set(false);}
 /** A repository refresh during startup makes the first load stale; wait for it to settle and retry before reporting. */
 async reload(attempt=0){const api=this.apiValue(),scope=this.scopeValue(),epoch=this.epoch,revision=this.acceptedRevision;if(!api||!scope)return;try{const state=await api.load({scope});if(this.disposed||epoch!==this.epoch||revision!==this.acceptedRevision)return;this.state.set(state);this.acceptedChange.emit(state.accepted);}catch(e){if(epoch!==this.epoch||revision!==this.acceptedRevision)return;if(attempt<5&&/stale|changed/i.test(e instanceof Error?e.message:String(e))){setTimeout(()=>{if(!this.disposed&&epoch===this.epoch&&revision===this.acceptedRevision)void this.reload(attempt+1);},500*(attempt+1));return;}this.error.set('Saved agent context is unavailable. Your manual Sources and code review are unchanged.');}}
 decline(){this.autoFiles.set(false);this.stopped.set(false);this.stopProgress();this.stopPolling();this.resultReady.set(false);this.preview.set(null);if(this.pending)void this.apiValue()?.cancel({requestId:this.pending}).catch(()=>{});this.epoch++;this.pending=null;this.busy.set(false);this.preparing.set(false);this.plan.set(null);}
 changeConfiguration(){this.decline();}
 changeProvider(value:GenerationProvider){this.changeConfiguration();this.provider.set(value);this.model.set('');}
 changeModel(value:string){this.changeConfiguration();this.model.set(value);}
 recreate(){void this.analyse('file',true);}
 async resumeBackground(){
  const api=this.apiValue(),scope=this.scopeValue(),epoch=this.epoch;
  if(!api?.resumeBackground||!scope||this.resumingBackground())return;
  this.resumingBackground.set(true);
  this.backgroundError.set('');
  this.acceptedRevision++;
  try{
   await api.resumeBackground({scope,consent:true});
   if(epoch===this.epoch)await this.reload();
  }catch{
   if(epoch===this.epoch)this.backgroundError.set('Could not resume file explanations. Refresh Context and try again.');
  }finally{this.resumingBackground.set(false);}
 }
 async analyse(purpose:'briefing'|'file'=this.view==='file'?'file':'briefing',refresh=false,attempt=0){
  const api=this.apiValue(),scope=this.scopeValue();if(!api||!scope||this.preparing()||this.busy())return;
  if(this.model()&&!validGenerationModel(this.model())){this.error.set('Enter a model ID or alias, or leave blank for the CLI default.');return;}
  if(purpose==='file'&&(!this.activeValue()||this.view!=='file'||!this.selectedPath))return;
  ++this.intent;this.checkingCache.set(false);this.cacheStale.set(false);this.pendingPurpose=purpose;this.pendingKind.set(purpose);const targetFile=this.selectedPath;const epoch=this.epoch;this.acceptedRevision++;this.startProgress();this.preparing.set(true);this.error.set('');
  let retry=false;this.runningApi=api;this.scopeChanged=false;
  try{
   try{localStorage.setItem('rift:context-analysis-selection',JSON.stringify({provider:this.provider(),model:this.model()}));}catch{}
   const plan=await api.prepare({scope,purpose,...(purpose==='file'?{targetFile:targetFile!,...(refresh?{refresh:true as const}:{})}:{}),provider:this.provider(),...(this.model()?{model:this.model()}:{}),allSources:true,sourceIds:[],includeBackground:true});
   if(epoch!==this.epoch)return;this.plan.set(plan);this.preparing.set(false);this.busy.set(true);
   const id=`semantic-${this.requestNamespace}-${++this.serial}`;this.pending=id;
   const generation=api.generate({scope,planId:plan.id,requestId:id,consent:true});void this.pollProgress(api,scope,id,epoch);
   const result=await generation;
   if(epoch!==this.epoch)return;this.nativeProgress.update(p=>p?{...p,phase:'checking'}:p);
   // Analyse authorizes local persistence, never future prompt inclusion.
   const accepted=await api.accept({scope,previewId:result.id});
   if(epoch!==this.epoch)return;this.acceptedRevision++;this.preview.set(null);this.state.update(s=>({...(s??{}),scope,accepted,outdated:false,providers:s?.providers??[]}));this.acceptedChange.emit(accepted);void this.reload();if(api.progress){try{const final=await api.progress({scope,requestId:id});if(epoch!==this.epoch)return;this.nativeProgress.set(final);}catch{}}this.settingsOpen.set(false);this.resultReady.set(true);
  }catch(e){if(epoch===this.epoch){const message=(e instanceof Error?e.message:'Analysis failed. Check your CLI login and retry.').replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'');
   if(attempt<3&&this.transient(message)&&!/cancelled/i.test(message))retry=true;else{this.stopped.set(true);this.error.set(message.slice(0,700));}}}
  finally{if(epoch===this.epoch){this.pendingPurpose=null;this.stopProgress();this.stopPolling();if(this.pending)void api.cancel({requestId:this.pending}).catch(()=>{});this.pending=null;this.busy.set(false);this.preparing.set(false);}
   this.runningApi=null;const changed=this.scopeChanged;this.scopeChanged=false;
   if(epoch===this.epoch&&!this.disposed){
    // The scope moved on during the run: pick up the fresh scope (the saved result loads, marked outdated if code changed).
    if(changed&&!retry)void this.reload();
    if(retry){await new Promise(r=>setTimeout(r,1500*(attempt+1)));
     // Wait for the refreshed scope to arrive before starting again.
     for(let i=0;i<40&&!this.scopeValue()&&!this.disposed;i++)await new Promise(r=>setTimeout(r,250));
     if(epoch===this.epoch&&!this.disposed&&!this.busy()&&!this.preparing()){if(this.scopeValue())void this.analyse(purpose,refresh,attempt+1);else{this.stopped.set(true);this.error.set('The repository kept changing while Context was starting. Retry when it settles.');}}}
   }}
 }
 async include(event:Event){const box=event.target as HTMLInputElement,included=box.checked;box.checked=this.state()?.accepted?.included??false;const api=this.apiValue(),scope=this.scopeValue(),epoch=this.epoch;if(!api||!scope)return;try{const accepted=await api.setIncluded({scope,included});if(epoch!==this.epoch)return;this.acceptedRevision++;this.state.update(s=>s?{...s,accepted}:s);this.acceptedChange.emit(accepted);}catch{if(epoch===this.epoch)this.error.set('Future-prompt inclusion was not saved. Nothing changed.');}}
 timestamp(time:number){return new Date(time).toLocaleString();}
 ngOnDestroy(){this.disposed=true;clearInterval(this.backgroundPoll);this.invalidate();this.progressChange.emit('');}
}
