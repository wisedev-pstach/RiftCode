import {Component,ChangeDetectionStrategy,Input,Output,EventEmitter,signal,computed,effect,untracked,OnDestroy} from '@angular/core';
import type {ContextScope} from '../../shared/context-workspace';
import type {ContextGenerationApi,GenerationPlan,GeneratedContext,GenerationProvider,GenerationState,ContextEvidence,GenerationProgress} from '../../shared/context-generation';
import {renderBriefingMarkdown} from './context-briefing-markdown';
import {validGenerationModel} from '../../shared/context-generation';
import {ContextRoleComponent,ContextClaimComponent} from './context-semantic-parts.component';
@Component({selector:'rift-semantic-context',standalone:true,imports:[ContextRoleComponent,ContextClaimComponent],changeDetection:ChangeDetectionStrategy.OnPush,templateUrl:'./semantic-context.component.html',styles:[`
:host{display:block;min-width:0}.activity-peek{position:relative;margin-top:8px}.activity-peek>button{font-size:11px;min-height:26px;padding:3px 7px}.activity-popover{display:none;border:1px solid var(--ws-line);border-radius:5px;padding:10px;margin-top:6px;background:var(--ws-surface);max-height:240px;overflow:auto;font-size:11px}.activity-peek:hover .activity-popover,.activity-peek:focus-within .activity-popover,.activity-popover.pinned{display:block}.activity-peek.dismissed .activity-popover{display:none}.activity-popover ol{padding-left:18px;margin-bottom:0}.analysis-progress{padding:10px 0 2px}.progress-heading{display:flex;justify-content:space-between;gap:10px;align-items:baseline}.progress-heading strong{font-size:12px;font-weight:500}.analysis-progress progress{display:block;width:100%;height:4px;margin:10px 0 7px;accent-color:var(--ws-accent)}.progress-counts{font-size:11px;color:var(--ws-muted)}.analysis-progress .progress-note{font-size:11px;margin:6px 0 0;line-height:1.5}@media(prefers-reduced-motion:reduce){.analysis-progress *{animation:none!important;transition:none!important}}.configuration{display:grid;grid-template-columns:minmax(110px,1fr) minmax(140px,1.4fr);gap:8px}.configuration label{margin:4px 0}.analysis-controls{border-bottom:1px solid var(--ws-line);padding-bottom:12px;margin-bottom:16px}.analysis-controls .actions{margin:8px 0}.disclosure{font-size:11px;color:var(--ws-muted);line-height:1.5}*{box-sizing:border-box}h2{font-size:16px;line-height:1.4;margin:4px 0 10px;font-weight:600}h3{font-size:11px;letter-spacing:.03em;color:var(--ws-muted);margin:20px 0 6px;font-weight:600}p{line-height:1.65;margin:8px 0;overflow-wrap:anywhere}.muted,.provenance{color:var(--ws-muted);font-size:11px}.provenance{line-height:1.7}.setup{padding:8px 0 18px}.setup-icon{width:28px;height:28px;color:var(--ws-accent);margin-bottom:14px}.actions{display:flex;gap:7px;flex-wrap:wrap;margin:14px 0}button,select,input[type=text]{font:inherit;color:inherit;background:var(--ws-surface);border:1px solid var(--ws-line);border-radius:4px;padding:7px 9px;min-height:30px;cursor:pointer}button:hover{background:var(--ws-hover)}button:focus-visible,select:focus-visible,input:focus-visible{outline:2px solid var(--ws-accent);outline-offset:2px}button:disabled{opacity:.45;cursor:default}.primary{border-color:var(--ws-accent)}label{display:block;margin:12px 0;line-height:1.6}label select,label input[type=text]{display:block;margin-top:5px;width:100%}label input[type=text]{margin-right:0;cursor:text}input{margin-right:7px}.consent{border-top:1px solid var(--ws-line);padding-top:16px}.notice{border-left:2px solid var(--ws-accent);padding:7px 10px;background:var(--ws-hover);font-size:11px}details{border-bottom:1px solid var(--ws-line);padding:10px 0}summary{cursor:pointer;line-height:1.6;min-height:28px}ul,ol{padding-left:20px}li{line-height:1.6;overflow-wrap:anywhere}.file-title{display:flex;align-items:center;gap:7px;flex-wrap:wrap}.file-title button{min-width:0;overflow-wrap:anywhere;text-align:left;border:0;padding-left:0}.path{font-size:11px;color:var(--ws-muted);overflow-wrap:anywhere}.preview{border-left:2px solid var(--ws-accent);padding-left:12px}.order-row{display:flex;gap:6px;align-items:center;margin:6px 0}.order-row button{border:0;text-align:left;overflow-wrap:anywhere}.unknown{color:var(--ws-muted)}
`]} )
export class SemanticContextComponent implements OnDestroy {
 @Input() set api(value:ContextGenerationApi|undefined){this.apiValue.set(value);}readonly apiValue=signal<ContextGenerationApi|undefined>(undefined);
 @Input() set scope(value:ContextScope|null){this.scopeValue.set(value);}readonly scopeValue=signal<ContextScope|null>(null);
 @Input() set active(value:boolean){this.activeValue.set(value);}readonly activeValue=signal(false);
 @Input() set view(value:'briefing'|'file'){this.viewValue.set(value);}get view(){return this.viewValue();}readonly viewValue=signal<'briefing'|'file'>('briefing');
 @Input() set selectedPath(value:string|null){this.pathValue.set(value);}get selectedPath(){return this.pathValue();}readonly pathValue=signal<string|null>(null);
 readonly autoFiles=signal(true);readonly hasBriefing=computed(()=>!!this.state()?.accepted?.markdown);readonly briefingHtml=computed(()=>renderBriefingMarkdown(this.displayed()?.markdown??''));
 readonly settingsOpen=signal(false);readonly checkingCache=signal(false);readonly cacheStale=signal(false);
 private intent=0;private pendingPurpose:'briefing'|'file'|null=null;
 private async fileIntent(){const intent=++this.intent;this.checkingCache.set(false);this.cacheStale.set(false);const active=this.activeValue(),view=this.viewValue(),path=this.pathValue(),enabled=this.autoFiles(),ready=this.hasBriefing();this.provider();this.model();const api=this.apiValue(),scope=this.scopeValue();
  const pending=this.pendingPurpose==='file'?this.pending:null;if(this.pendingPurpose==='file')this.invalidate();
  if(pending)await api?.cancel({requestId:pending}).catch(()=>{});
  if(intent!==this.intent||this.disposed||!active||view!=='file'||!path||!enabled||!ready||!api||!scope)return;
  const cached=this.state()?.accepted;
  if(cached?.content.files.some(f=>f.path===path)&&cached.provider===this.provider()&&(cached.selection.model??'')===this.model()&&cached.scope.repositoryToken===scope.repositoryToken&&cached.scope.comparisonToken===scope.comparisonToken){
   this.checkingCache.set(true);this.cacheStale.set(false);
   try{const plan=await api.prepare({scope,purpose:'file',targetFile:path,provider:this.provider(),...(this.model()?{model:this.model()}:{}),allSources:true,sourceIds:[],includeBackground:true});
    if(intent!==this.intent||this.disposed)return;
    const stale=plan.fingerprint!==cached.fingerprint;this.cacheStale.set(stale);this.state.update(s=>s?.accepted?.id===cached.id?{...s,outdated:stale}:s);
   }catch{if(intent===this.intent&&!this.disposed)this.cacheStale.set(true);}
   finally{if(intent===this.intent&&!this.disposed)this.checkingCache.set(false);}
   return;
  }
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
 constructor(){try{const last=JSON.parse(localStorage.getItem('rift:context-analysis-selection')??'null');if(last&&['claude','codex','opencode'].includes(last.provider)){this.provider.set(last.provider);if(validGenerationModel(last.model))this.model.set(last.model);}}catch{}effect(()=>{this.activeValue();this.viewValue();this.pathValue();this.autoFiles();this.hasBriefing();this.provider();this.model();this.apiValue();this.scopeValue();untracked(()=>void this.fileIntent());});effect(()=>this.progressChange.emit(this.preparing()||this.busy()?this.stage():''));effect(()=>{const api=this.apiValue(),scope=this.scopeValue();this.invalidate();this.state.set(null);this.preview.set(null);this.plan.set(null);this.error.set('');this.acceptedChange.emit(null);if(api&&scope)void this.reload();});}
 private invalidate(){this.stopped.set(false);this.stopProgress();this.stopPolling();this.resultReady.set(false);this.epoch++;if(this.pending)void this.apiValue()?.cancel({requestId:this.pending}).catch(()=>{});this.pending=null;this.busy.set(false);this.preparing.set(false);}
 async reload(){const api=this.apiValue(),scope=this.scopeValue(),epoch=this.epoch,revision=this.acceptedRevision;if(!api||!scope)return;try{const state=await api.load({scope});if(this.disposed||epoch!==this.epoch||revision!==this.acceptedRevision)return;this.state.set(state);this.acceptedChange.emit(state.accepted);}catch(e){if(epoch===this.epoch&&revision===this.acceptedRevision)this.error.set('Saved agent context is unavailable. Your manual Sources and code review are unchanged.');}}
 decline(){this.autoFiles.set(false);this.stopped.set(false);this.stopProgress();this.stopPolling();this.resultReady.set(false);this.preview.set(null);if(this.pending)void this.apiValue()?.cancel({requestId:this.pending}).catch(()=>{});this.epoch++;this.pending=null;this.busy.set(false);this.preparing.set(false);this.plan.set(null);}
 changeConfiguration(){this.decline();}
 changeProvider(value:GenerationProvider){this.changeConfiguration();this.provider.set(value);this.model.set('');}
 changeModel(value:string){this.changeConfiguration();this.model.set(value);}
 async analyse(purpose:'briefing'|'file'=this.view==='file'?'file':'briefing'){
  const api=this.apiValue(),scope=this.scopeValue();if(!api||!scope||this.preparing()||this.busy())return;
  if(this.model()&&!validGenerationModel(this.model())){this.error.set('Enter a model ID or alias, or leave blank for the CLI default.');return;}
  if(purpose==='file'&&(!this.activeValue()||this.view!=='file'||!this.selectedPath))return;
  ++this.intent;this.checkingCache.set(false);this.cacheStale.set(false);this.pendingPurpose=purpose;const targetFile=this.selectedPath;const epoch=this.epoch;this.acceptedRevision++;this.startProgress();this.preparing.set(true);this.error.set('');
  try{
   try{localStorage.setItem('rift:context-analysis-selection',JSON.stringify({provider:this.provider(),model:this.model()}));}catch{}
   const plan=await api.prepare({scope,purpose,...(purpose==='file'?{targetFile:targetFile!}:{}),provider:this.provider(),...(this.model()?{model:this.model()}:{}),allSources:true,sourceIds:[],includeBackground:true});
   if(epoch!==this.epoch)return;this.plan.set(plan);this.preparing.set(false);this.busy.set(true);
   const id=`semantic-${this.requestNamespace}-${++this.serial}`;this.pending=id;
   const generation=api.generate({scope,planId:plan.id,requestId:id,consent:true});void this.pollProgress(api,scope,id,epoch);
   const result=await generation;
   if(epoch!==this.epoch)return;this.nativeProgress.update(p=>p?{...p,phase:'checking'}:p);
   // Analyse authorizes local persistence, never future prompt inclusion.
   const accepted=await api.accept({scope,previewId:result.id});
   if(epoch!==this.epoch)return;this.acceptedRevision++;this.preview.set(null);this.state.update(s=>({scope,accepted,outdated:false,providers:s?.providers??[]}));this.acceptedChange.emit(accepted);if(api.progress){try{const final=await api.progress({scope,requestId:id});if(epoch!==this.epoch)return;this.nativeProgress.set(final);}catch{}}this.settingsOpen.set(false);this.resultReady.set(true);
  }catch(e){if(epoch===this.epoch){this.stopped.set(true);const message=e instanceof Error?e.message:'Analysis failed. Check your CLI login and retry.';this.error.set(message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'').slice(0,700));}}
  finally{if(epoch===this.epoch){this.pendingPurpose=null;this.stopProgress();this.stopPolling();if(this.pending)void api.cancel({requestId:this.pending}).catch(()=>{});this.pending=null;this.busy.set(false);this.preparing.set(false);}}
 }
 async include(event:Event){const box=event.target as HTMLInputElement,included=box.checked;box.checked=this.state()?.accepted?.included??false;const api=this.apiValue(),scope=this.scopeValue(),epoch=this.epoch;if(!api||!scope)return;try{const accepted=await api.setIncluded({scope,included});if(epoch!==this.epoch)return;this.acceptedRevision++;this.state.update(s=>s?{...s,accepted}:s);this.acceptedChange.emit(accepted);}catch{if(epoch===this.epoch)this.error.set('Future-prompt inclusion was not saved. Nothing changed.');}}
 timestamp(time:number){return new Date(time).toLocaleString();}
 ngOnDestroy(){this.disposed=true;this.invalidate();this.progressChange.emit('');}
}
