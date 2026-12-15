import {NgTemplateOutlet} from '@angular/common';
import {ChangeDetectionStrategy, Component, EventEmitter, Input, OnDestroy, Output, signal} from '@angular/core';
import {hasFactoryBrief,MAX_FACTORY_CONTEXT_SOURCES,validFactoryContextLink,type FactoryApi,type FactoryDraftInput,type FactoryWorkspaceView,type FactoryReviewView,type FactoryArtifactView,type FactoryProjectKind,type FactoryTaskInput,type FactoryTaskStatus,type FactoryPlanningProgress,type FactoryPlanningStage,type FactoryRunProgress,type FactoryTaskActivityEntry,type FactoryContextSource} from '../../shared/factory-api';
import {factoryPlanningConsents,type FactoryProvider,type FactoryProviderConsent} from '../../shared/factory-provider';
import {FactoryDocuments} from './factory-documents.component';
import {ReviewChatComponent} from './review-chat.component';
import type {FactoryChangedFile} from '../../shared/factory';
import type {VerificationCommandDTO} from '../../shared/factory-verification';

const emptyDraft=():FactoryDraftInput=>({title:'',requirements:'',architecture:'',diagram:'',tasks:[],commands:[]});
const copy=<T>(value:T):T=>structuredClone(value);
const planningStages:Record<FactoryPlanningStage,string>={
 'reading-context':'Reading the repository and brief',
 'checking-provider':'Checking the planning provider',
 'drafting':'Drafting tasks and verification checks',
 'validating':'Validating the plan',
 'saving':'Saving the plan'
};
const runStages:Record<FactoryRunProgress['stage'],string>={
 'checking-provider':'Checking the provider',
 'workspace-snapshot':'Preparing the workspace snapshot',
 'implementing':'Implementing the task',
 'verifying':'Verifying the changes',
 'repairing':'Making repairs from check results',
 'saving-review':'Saving the revision for review'
};
const taskLabels:Record<FactoryTaskStatus,string>={
 pending:'Queued',implementing:'Working',verifying:'Verifying',repairing:'Repairing',
 readyforreview:'Ready for review',blocked:'Blocked',failed:'Failed',stopped:'Stopped',interrupted:'Interrupted'
};
function elapsedTime(milliseconds:number):string{
 const seconds=Math.max(0,Math.floor(milliseconds/1000));
 return `${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`;
}
@Component({selector:'rift-factory-workbench',standalone:true,imports:[FactoryDocuments,NgTemplateOutlet,ReviewChatComponent],changeDetection:ChangeDetectionStrategy.OnPush,templateUrl:'./factory-workbench.component.html',styles:[`
:host{display:flex;flex-direction:column;height:100%;min-height:0;min-width:0;color:var(--fw-text,#e1e6ed);background:var(--fw-bg,#0b0d10);font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;--fw-bg:#0b0d10;--fw-surface:#13171c;--fw-hover:#20262d;--fw-line:#303842;--fw-text:#e1e6ed;--fw-muted:#a0acb8;--fw-accent:#c8ff63;--fw-ink:#18210d;--fw-add:#a0e4b8;--fw-del:#f2aaa2}
:host-context([data-theme=light]),:host-context(.light){color-scheme:light;--fw-bg:#fafbfc;--fw-surface:#fff;--fw-hover:#edf1f4;--fw-line:#cbd3dc;--fw-text:#25313e;--fw-muted:#586675;--fw-accent:#476a1c;--fw-ink:#fff;--fw-add:#236240;--fw-del:#9b342b}
*{box-sizing:border-box}button,input,textarea,select{font:inherit;color:inherit}button{border:1px solid var(--fw-line);background:var(--fw-surface);border-radius:5px;min-height:32px;padding:4px 11px;cursor:pointer}button:hover:not(:disabled),button.selected{background:var(--fw-hover)}button:disabled{opacity:.55;cursor:not-allowed}button.primary{background:var(--fw-accent);color:var(--fw-ink);font-weight:600}button:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible,summary:focus-visible{outline:2px solid var(--fw-accent);outline-offset:2px}header,nav,footer{display:flex;align-items:center;gap:10px;padding:12px 20px;flex-shrink:0;border-bottom:1px solid var(--fw-line)}header{background:var(--fw-surface)}header strong{letter-spacing:.06em}nav{padding:8px 20px;gap:6px}nav button{border-color:transparent}footer{border-top:1px solid var(--fw-line);border-bottom:0;min-height:60px;flex-wrap:wrap;background:var(--fw-surface)}.grow{flex:1;min-width:0}.muted,small{color:var(--fw-muted)}small{font-size:12px}.body{display:grid;grid-template-columns:minmax(0,1fr) 260px;min-height:0;flex:1;overflow:hidden}.scroll{min-height:0;overflow:auto;padding:24px;min-width:0}aside{border-left:1px solid var(--fw-line);background:var(--fw-surface);padding:18px;overflow:auto;min-width:0}h1{font-size:20px;font-weight:550;letter-spacing:-.4px;margin:0 0 5px}h2{font-size:15px;font-weight:600;margin:0 0 8px}h3{font-size:13px;margin:12px 0 6px}p{margin:0 0 16px}label{display:flex;flex-direction:column;gap:5px;margin:14px 0}input:not([type=checkbox]),textarea,select{width:100%;background:var(--fw-bg);border:1px solid var(--fw-line);border-radius:4px;padding:8px;min-width:0}textarea{resize:vertical;min-height:90px;line-height:1.6}.large{min-height:260px}input[type=checkbox]{accent-color:var(--fw-accent)}.check{flex-direction:row;align-items:flex-start;gap:9px}.check input{margin-top:4px}.row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.row>*{min-width:0}.columns{display:grid;grid-template-columns:1fr 1fr;gap:12px}details{border:1px solid var(--fw-line);border-radius:5px;margin:10px 0;padding:10px 12px}summary{cursor:pointer;font-weight:550}.error{padding:10px 20px;background:var(--fw-hover);color:var(--fw-del);border-bottom:1px solid var(--fw-line);white-space:pre-wrap;max-height:110px;overflow:auto}.pill{display:inline-block;border:1px solid var(--fw-line);padding:2px 7px;border-radius:4px;font-size:11px}.artifact{display:block;text-align:left;width:100%;margin:8px 0;overflow-wrap:anywhere;white-space:normal}.artifact small{display:block}pre,code,.mono{font:12px/1.7 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:12px;background:var(--fw-bg);border:1px solid var(--fw-line);border-radius:4px;margin:10px 0;max-height:460px;overflow:auto}.patch{white-space:pre;overflow-wrap:normal}.patch span{display:block}.addition{color:var(--fw-add)}.deletion{color:var(--fw-del)}.hunk{color:var(--fw-muted)}.queue{display:grid;grid-template-columns:220px minmax(0,1fr);gap:20px}.queue-list{min-width:0}.review-head{overflow-wrap:anywhere}.tabs{display:flex;gap:6px;flex-wrap:wrap;margin:12px 0}.diagram{width:100%;max-height:420px;border:1px solid var(--fw-line);background:var(--fw-surface)}.diagram rect{fill:var(--fw-hover);stroke:var(--fw-line)}.diagram text{fill:var(--fw-text);font:13px sans-serif}.diagram line{stroke:var(--fw-muted);stroke-width:2}.status-row{display:grid;grid-template-columns:1fr auto;gap:8px;border-bottom:1px solid var(--fw-line);padding:12px 0}.feedback{min-height:64px} .path{overflow-wrap:anywhere}.source-label{font-size:11px;letter-spacing:.03em;text-transform:uppercase;color:var(--fw-muted)}
@media(max-width:1100px){.body{grid-template-columns:minmax(0,1fr) 220px}.scroll{padding:18px}.queue{grid-template-columns:175px minmax(0,1fr);gap:12px}header,nav,footer{padding-left:14px;padding-right:14px}.columns{grid-template-columns:1fr}footer small{max-width:250px}}
.body:not(.advanced){grid-template-columns:minmax(0,1fr)}
.creation-location{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.creation-location strong{letter-spacing:0}
.creation-location span,.branch-label{color:var(--fw-muted)}
.branch-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%;padding:2px 6px;border:1px solid var(--fw-line);border-radius:4px}
nav{overflow:auto}
nav button{white-space:nowrap}
nav button.advanced-toggle{border-color:var(--fw-line)}
.guided{max-width:850px;margin:0 auto;padding:10px 0 30px}
.guided h1{font-size:clamp(23px,3vw,30px);margin-bottom:8px;line-height:1.2}
.planning-card{padding:18px 20px;margin-top:12px;border:1px solid var(--fw-line);border-radius:8px;background:var(--fw-surface)}
.brief>.planning-card{padding:20px 24px}
.brief label{margin:0 0 18px;font-weight:600}
.brief label small{font-weight:400}
.brief input,.brief textarea,.brief select{font-weight:400}
.brief textarea{min-height:120px}
.planning-actions{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;flex-wrap:wrap}
.planning-actions label{margin:0;min-width:170px}
.planning-actions button{min-height:37px}
.plan-button{display:inline-flex;align-items:center;justify-content:center;gap:7px}
.plan-button[aria-busy=true]::before{content:'';width:11px;height:11px;border:1.5px solid currentColor;border-right-color:transparent;border-radius:50%;animation:planning-spin .8s linear infinite}
@keyframes planning-spin{to{transform:rotate(360deg)}}
.run-summary{margin:18px 0;padding:14px 0;border-top:1px solid var(--fw-line);border-bottom:1px solid var(--fw-line)}
.run-summary p{margin:6px 0 0;overflow-wrap:anywhere}
.run-summary .row{column-gap:8px;row-gap:4px}
.run-summary progress{display:block;width:100%;height:6px;margin-top:8px;accent-color:var(--fw-accent)}
.run-summary time{font-variant-numeric:tabular-nums}
.run-spinner{flex:none;width:11px;height:11px;border:1.5px solid var(--fw-accent);border-right-color:transparent;border-radius:50%;animation:planning-spin .8s linear infinite}
.status-row.active{color:var(--fw-accent)}
.status-row .task-message{margin-top:3px;overflow-wrap:anywhere}
.task-run-controls{display:flex;align-items:center;gap:8px;align-self:start}
.task-activity-button{display:grid;place-items:center;min-height:28px;width:28px;padding:0;background:transparent;color:var(--fw-muted)}
.task-activity-button svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.4;stroke-linecap:round;stroke-linejoin:round}
.task-activity-button[aria-expanded=true]{background:var(--fw-hover);color:var(--fw-text)}
.task-activity{color:var(--fw-text);grid-column:1/-1;background:var(--fw-surface);border:1px solid var(--fw-line);border-radius:5px;padding:8px 12px}
.task-activity p{margin:0;color:var(--fw-muted)}
.task-activity ol{list-style:none;padding:0;margin:0;max-height:206px;overflow:auto}
.task-activity li{display:flex;align-items:baseline;gap:8px;padding:4px 0}
.task-activity li+li{border-top:1px solid var(--fw-line)}
.task-activity li div{overflow-wrap:anywhere}
.task-activity li code{color:var(--fw-muted);margin-left:6px}
.task-activity li small{margin-left:auto;white-space:nowrap}
.task-activity .activity-result{color:var(--fw-muted);font-size:12px}
.task-activity .activity-failed{color:var(--fw-del)}
.queue-preview{max-width:850px;margin:0 auto}
.queue-preview h2{color:var(--fw-muted);margin:18px 0 6px}
.queue-revision{display:flex;align-items:center;gap:12px;width:100%;margin-bottom:6px;padding:12px;text-align:left}
.queue-revision strong,.queue-revision small{display:block;overflow-wrap:anywhere}
.queue-revision small{margin-top:3px}
.queue-arrow{color:var(--fw-muted);margin-left:auto}
.creation-review{display:flex;flex-direction:column;flex:1;min-height:0}
.revision-top{gap:14px;justify-content:space-between}
.revision-top h1{font-size:clamp(17px,2.4vw,25px);overflow-wrap:anywhere;margin:2px 0 0}
.revision-origin{color:var(--fw-muted);font-weight:550}
.revision-links{display:flex;flex-wrap:wrap;gap:6px}
.revision-state{margin-left:6px}
.revision-grid{min-height:0;flex:1;display:grid;grid-template-columns:minmax(180px,23%) minmax(0,1fr)}
.revision-files{border-left:0;border-right:1px solid var(--fw-line);padding:14px;overflow:auto}
.revision-file{display:flex;align-items:flex-start;text-align:left;width:100%;margin:4px 0;padding:7px 8px;gap:7px;overflow-wrap:anywhere}
.revision-file .file-status{font-size:11px;width:17px;flex-shrink:0;text-align:center;color:var(--fw-muted);font-weight:600}
.revision-file small{display:block;font-size:11px}
.revision-files .file-added{color:var(--fw-add)}
.revision-files .file-deleted{color:var(--fw-del)}
.revision-main{display:flex;flex-direction:column;min-width:0;min-height:0}
.revision-main nav{overflow-x:auto;flex-wrap:nowrap}
.revision-content{flex:1;min-height:0;overflow:auto;padding:16px}
.revision-content .patch{max-height:none;min-height:64px}
.revision-content .patch span{display:block;min-width:max-content;padding:0 6px}
.revision-content .patch .addition{background:color-mix(in srgb,var(--fw-add) 10%,transparent)}
.revision-content .patch .deletion{background:color-mix(in srgb,var(--fw-del) 10%,transparent)}
.revision-actions{align-items:flex-end}
.revision-actions label{margin:0;flex:1;min-width:min(220px,100%);max-width:720px}
.revision-actions textarea{min-height:38px;max-height:160px;padding:6px 8px;resize:vertical}
.revision-action-note{align-self:center}
@media(max-width:650px){.revision-top{gap:7px}.revision-grid{grid-template-columns:minmax(115px,30%) minmax(0,1fr)}.revision-files,.revision-content{padding:10px}}
.run-review{margin:16px 0}
@media(prefers-reduced-motion:reduce){.plan-button[aria-busy=true]::before,.run-spinner{animation:none}}
.planning-note,.plan-title{margin:12px 0 0;color:var(--fw-muted)}
.context-sources{margin:0 0 18px;padding:12px 0 14px;border-block:1px solid var(--fw-line)}
.context-sources h2{margin-bottom:3px}
.context-chat{flex:1}
.context-chat-launch{margin-left:auto}
.context-sources p{margin:0 0 9px}
.context-sources .source-error{color:var(--fw-del);margin:7px 0 0}
.source-actions,.source-list li{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.source-actions input{flex:1;min-width:170px}
.source-list{padding:0;margin:6px 0 9px;list-style:none}
.source-list li{border-bottom:1px solid var(--fw-line);padding:6px 0}
.source-list li>span{flex:1;min-width:0;overflow-wrap:anywhere}
.planning-status{display:flex;align-items:baseline;gap:4px 10px;flex-wrap:wrap;color:var(--fw-muted);font-size:12px}
.planning-status time{font-variant-numeric:tabular-nums}
.planning-message{color:var(--fw-del);overflow-wrap:anywhere;white-space:pre-wrap;margin:0}
.plan-title{font-size:15px;margin-top:3px}
.approach p,.task-description{white-space:pre-wrap;overflow-wrap:anywhere;margin:0;color:var(--fw-muted)}
.task-heading{margin-top:24px}
.task-heading h2{margin:0}
.task-card h3{margin:0;font-size:15px}
.task-description{margin-top:8px}
.task-card details,.verification details{padding:8px 0;border:0;border-top:1px solid var(--fw-line);border-radius:0;margin:12px 0 0}
.task-card details ul{padding-left:19px}
.task-card details p{margin:8px 0 0}
.task-card .quiet{color:var(--fw-muted);border-color:transparent}
.needs-plan{border-radius:4px;border:1px solid var(--fw-line);padding:3px 7px}
.add-task{display:flex;align-items:center;gap:8px;margin:16px 0 10px}
.add-task button{white-space:nowrap;min-height:36px}
.plan-completion{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:0 0 20px}
.verification p{margin-bottom:10px}
.verification-command{margin-top:8px;overflow-wrap:anywhere}
.verification-command small{display:block}
.empty-plan{margin:8px 0 12px}
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media(max-width:650px){header{flex-wrap:wrap}.creation-location{flex-basis:100%}.brief>.planning-card,.planning-card{padding:14px}.add-task,.planning-actions{align-items:stretch}.planning-actions label{width:100%}.guided{padding-top:0}}
`]})
export class FactoryWorkbench implements OnDestroy {
 @Output() readonly exit=new EventEmitter<'review'|'home'>();
 @Output() readonly revisionOpened=new EventEmitter<string>();
 @Output() readonly returnedToQueue=new EventEmitter<void>();
 @Input() reviewInWorkspace=false;
 @Input() showingRevision=false;
 @Input() repositoryLabel='';
 private branchValue='';
 @Input() set branch(value:string){
  if(this.branchValue!==value){this.branchValue=value;this.contextChatOpen.set(false);}
 }
 get branch():string{return this.branchValue;}
 @Input() projectKind:FactoryProjectKind='feature';
 private bridge:FactoryApi|null=null;
 readonly contextChatOpen=signal(false);
 get contextChat(){return this.bridge?.saveContextDocument?this.bridge.contextChat:undefined;}
 private context=0; private request=0; private reviewRequest=0;private artifactRequest=0;private timer:ReturnType<typeof setTimeout>|null=null;private destroyed=false;private rootValue='';
 @Input() set api(value:FactoryApi){if(this.bridge===value)return;this.bridge=value;this.reset();}
 @Input() set root(value:string){if(value===this.rootValue)return;this.rootValue=value;if(this.bridge)this.reset();}
 readonly state=signal<FactoryWorkspaceView|null>(null); readonly draft=signal<FactoryDraftInput>(emptyDraft());readonly dirty=signal(false);readonly loading=signal(false);readonly pending=signal('');readonly error=signal('');
 readonly step=signal('requirements');
 readonly stages=['requirements','architecture','plan','run','review'];
 readonly guidedStages=['requirements','plan','run','review'];
 readonly advanced=signal(false);
 readonly newTaskTitle=signal('');
 readonly contextLink=signal('');
 readonly contextLinkError=signal('');
 readonly maxContextSources=MAX_FACTORY_CONTEXT_SOURCES;
 readonly planningProgress=signal<FactoryPlanningProgress|null>(null);
 readonly runActivity=signal<FactoryRunProgress|null>(null);
 readonly expandedTaskActivity=signal('');
 readonly taskActivity=signal<FactoryTaskActivityEntry[]>([]);
 readonly taskActivityError=signal(false);
 readonly taskActivityLabels={running:'In progress',done:'Done',failed:'Failed',stopped:'Ended'};
 private taskActivityRequest=0;
 readonly taskLabels=taskLabels;
 readonly planningSince=signal<number|null>(null);
 readonly planningClock=signal(0);
 readonly planningStages=planningStages;
 readonly planningError=signal('');
 readonly planningStep=signal('');
 private planningTimer:ReturnType<typeof setTimeout>|null=null;
 private reset():void{this.context++;this.request++;this.reviewRequest++;this.artifactRequest++;this.cancelPoll();this.resetPlanning();this.runActivity.set(null);this.setTaskActivity('');this.contextChatOpen.set(false);this.state.set(null);this.draft.set(emptyDraft());this.dirty.set(false);this.error.set('');this.pending.set('');this.step.set('requirements');this.advanced.set(false);this.newTaskTitle.set('');this.contextLink.set('');this.contextLinkError.set('');this.clearConsent();this.clearEvidence();this.argumentTexts.set({});this.invalidArguments.set([]);void this.refresh();}
 private cancelPoll():void{if(this.timer)clearTimeout(this.timer);this.timer=null;}
 ngOnDestroy():void{this.destroyed=true;this.context++;this.cancelPoll();this.resetPlanning();}
 private valid(context:number):boolean{return !this.destroyed&&context===this.context;}
 private clearEvidence():void{this.reviewRequest++;this.artifactRequest++;this.selectedReview.set(null);this.selectedId.set('');this.file.set(null);this.artifact.set(null);this.reviewLoading.set(false);this.artifactLoading.set(false);this.comment.set('');}
 readonly argumentTexts=signal<Record<number,string>>({});readonly invalidArguments=signal<number[]>([]);
 private apply(value:FactoryWorkspaceView,replaceDraft=false):void{
  if(this.rootValue&&value.repositoryRoot!==this.rootValue){this.error.set('Repository context changed. Reopen Creation for the current repository.');return;}
  const previous=this.state();if(previous&&(previous.workspaceId!==value.workspaceId||previous.repositoryRoot!==value.repositoryRoot)){this.context++;this.loading.set(false);this.pending.set('');this.resetPlanning();this.contextLink.set('');this.contextLinkError.set('');this.clearEvidence();this.clearConsent();this.dirty.set(false);replaceDraft=true;}
  if(!previous){
   this.provider.set(value.approval?.provider??(value.providers.some(p=>p.provider==='codex'&&p.available)?'codex':value.providers.some(p=>p.provider==='claude'&&p.available)?'claude':'codex'));
   if(value.approval||['running','stopping'].includes(value.runState))this.step.set('run');
  }
  if(previous&&previous.draftRevision!==value.draftRevision)this.clearConsent();
  this.state.set(value);
  if(!this.running()||previous?.workspaceId!==value.workspaceId||previous.draftRevision!==value.draftRevision)this.runActivity.set(null);
  if(previous?.workspaceId!==value.workspaceId||previous.draftRevision!==value.draftRevision)this.setTaskActivity('');
  else void this.refreshTaskActivity();
  if(replaceDraft||!this.dirty()){this.draft.set(copy(value.draft));this.dirty.set(false);this.argumentTexts.set({});this.invalidArguments.set([]);}this.schedulePoll();
 }
 private schedulePoll():void{
  this.cancelPoll();
  if(this.running()&&!this.pending()&&!this.loading())this.timer=setTimeout(()=>void this.pollRun(),1000);
 }
 private async pollRun():Promise<void>{
  const api=this.bridge;
  if(!api?.runProgress||this.step()==='review'&&!this.showingRevision){await this.refresh();return;}
  const context=this.context,id=++this.request;
  const current=()=>this.valid(context)&&id===this.request;
  try{
   const activity=await api.runProgress();
   if(!current())return;
   this.runActivity.set(activity);
   if(!activity){await this.refresh();return;}
   const {runState,activeTaskId,tasks}=activity;
   this.state.update(state=>state?{...state,runState,activeTaskId,tasks}:state);
   void this.refreshTaskActivity();
  }catch{if(current())await this.refresh();}
  finally{if(current())this.schedulePoll();}
 }
 selectStep(step:string):void{
  this.step.set(step);
  if(step==='review'&&this.running())void this.refresh();
  if(step==='run')void this.refreshTaskActivity();
 }
 canShowTaskActivity():boolean{return !!this.bridge?.taskActivity;}
 toggleTaskActivity(taskId:string):void{
  this.setTaskActivity(this.expandedTaskActivity()===taskId?'':taskId);
  void this.refreshTaskActivity();
 }
 private setTaskActivity(taskId:string):void{
  this.taskActivityRequest++;
  this.expandedTaskActivity.set(taskId);
  this.taskActivity.set([]);
  this.taskActivityError.set(false);
 }
 private async refreshTaskActivity():Promise<void>{
  const api=this.bridge,taskId=this.expandedTaskActivity();
  if(!api?.taskActivity||!taskId||this.step()!=='run')return;
  const context=this.context,request=++this.taskActivityRequest;
  const current=()=>this.valid(context)&&request===this.taskActivityRequest;
  try{
   const entries=await api.taskActivity(taskId);
   if(current()){this.taskActivity.set(entries.slice().reverse());this.taskActivityError.set(false);}
  }catch{if(current())this.taskActivityError.set(true);}
 }
 runStage():string{
  const progress=this.runActivity();
  if(progress?.snapshot)return progress.snapshot.stage==='reading'?'Reading workspace files':'Saving the workspace snapshot';
  return progress?runStages[progress.stage]:'Preparing the run';
 }
 runElapsed(startedAt:number):string{return elapsedTime(Date.now()-startedAt);}
 runTaskTitle():string|undefined{
  const state=this.state();
  return state?.tasks.find(task=>task.id===state.activeTaskId)?.title;
 }
 reviewReadyCount():number{return this.state()?.tasks.filter(task=>task.status==='readyforreview').length??0;}
 recoveryNeeded():boolean{return ['blocked','failed','interrupted'].includes(this.state()?.runState??'');}
 async refresh():Promise<void>{if(!this.bridge||this.pending())return;const context=this.context,id=++this.request,api=this.bridge;this.loading.set(true);try{const value=await api.load();if(this.valid(context)&&id===this.request)this.apply(value);}catch(e){if(this.valid(context)&&id===this.request)this.error.set(this.message(e));}finally{if(this.valid(context)&&id===this.request){this.loading.set(false);this.schedulePoll();}}}
 edit(field:'title'|'requirements'|'architecture'|'diagram',event:Event):void{this.draft.update(d=>({...d,[field]:(event.target as HTMLInputElement).value}));this.changed();}
 running():boolean{return this.state()?.runState==='running'||this.state()?.runState==='stopping';}
 private message(e:unknown):string{return e instanceof Error?e.message:String(e);}
 async action(name:string,operation:(api:FactoryApi,current:()=>boolean)=>Promise<FactoryWorkspaceView>,replaceDraft=false):Promise<void>{
  if(!this.bridge||this.pending())return;
  const context=this.context,api=this.bridge,current=()=>this.valid(context);
  this.request++;this.loading.set(false);this.cancelPoll();this.pending.set(name);this.error.set('');
  try{const value=await operation(api,current);if(current())this.apply(value,replaceDraft);}
  catch(error){if(current())this.error.set(this.message(error));}
  finally{if(current()){this.pending.set('');this.schedulePoll();}}
 }
 save():void{if(this.invalidArguments().length)return;const input=copy(this.draft());void this.action('Saving draft',api=>api.saveDraft(input),true);}
 readonly provider=signal<FactoryProvider>('codex');readonly consents=signal<FactoryProviderConsent[]>([]);readonly contextConsent=signal(false);readonly attempts=signal(2);readonly runMs=signal(1200000);readonly instruction=signal('');
 readonly consentLabels:Record<FactoryProviderConsent,string>={'provider-execution':'Provider execution','provider-config-execution':'Provider configuration execution','workspace-write':'Workspace writes','claude-print-startup':'Claude print startup','opencode-private-server':'OpenCode private server'};
 requiredConsents():FactoryProviderConsent[]{return ['provider-execution','provider-config-execution','workspace-write',...(this.provider()==='claude'?['claude-print-startup' as const]:[]),...(this.provider()==='opencode'?['opencode-private-server' as const]:[])];}
 providerReady():boolean{return !!this.state()?.providers.some(p=>p.provider===this.provider()&&p.available);}
 consentReady():boolean{return this.contextConsent()&&this.requiredConsents().every(c=>this.consents().includes(c));}
 approvalReady():boolean{return !!this.state()&&!this.state()?.approval&&!this.pending()&&!this.running()&&!this.dirty()&&this.consentReady()&&Number.isSafeInteger(this.attempts())&&this.attempts()>=1&&this.attempts()<=5&&Number.isSafeInteger(this.runMs())&&this.runMs()>=100&&this.runMs()<=3600000;}
 startReady():boolean{const s=this.state();return !!s&&!this.pending()&&!this.dirty()&&s.runState==='idle'&&s.approvedRevision===s.draftRevision&&!!s.approval;}
 chooseProvider(event:Event):void{this.provider.set((event.target as HTMLSelectElement).value as FactoryProvider);this.clearConsent();}
 private clearConsent():void{this.consents.set([]);this.contextConsent.set(false);}
 toggleConsent(consent:FactoryProviderConsent,event:Event):void{const checked=(event.target as HTMLInputElement).checked;this.consents.update(v=>checked?[...v,consent]:v.filter(c=>c!==consent));}
 check(event:Event):boolean{return (event.target as HTMLInputElement).checked;}
 text(event:Event):string{return (event.target as HTMLInputElement).value;}
 number(event:Event):number{return Number(this.text(event));}
 private changed():void{this.dirty.set(true);this.clearConsent();}
 addTask(title='New task'):void{if(this.running()||this.pending()||this.draft().tasks.length>=100)return;let n=this.draft().tasks.length+1;while(this.draft().tasks.some(t=>t.id===`T${n}`))n++;this.draft.update(d=>({...d,tasks:[...d.tasks,{id:`T${n}`,title,description:'',acceptanceCriteria:[],dependencies:[],pathScope:[],testCommandIds:[]}]}));this.changed();}
 editTask(index:number,field:keyof FactoryTaskInput,event:Event,array=false):void{const value=this.text(event);this.draft.update(d=>({...d,tasks:d.tasks.map((t,i)=>i===index?{...t,[field]:array?value.split('\n').map(s=>s.trim()).filter(Boolean):value}:t)}));this.changed();}
 removeTask(index:number):void{
  this.draft.update(d=>{
   const removed=d.tasks[index];
   if(!removed)return d;
   const tasks=d.tasks.filter((_,i)=>i!==index).map(task=>({...task,dependencies:task.dependencies.filter(id=>id!==removed.id)}));
   const used=new Set(tasks.flatMap(task=>task.testCommandIds));
   const retired=new Set(removed.testCommandIds.filter(id=>!used.has(id)));
   return {...d,tasks,commands:this.advanced()?d.commands:d.commands.filter(command=>!retired.has(command.commandId))};
  });
  this.changed();
 }
 addGuidedTask():void{
  const title=this.newTaskTitle().trim();
  if(!title)return;
  this.addTask(title);
  this.newTaskTitle.set('');
 }
 stageLabel(stage:string):string{
  if(stage==='review')return 'Review queue';
  if(!this.advanced()){
   if(stage==='requirements')return this.projectKind==='feature'?'Feature brief':'Project brief';
   if(stage==='plan')return 'Implementation plan';
  }
  return stage.charAt(0).toUpperCase()+stage.slice(1);
 }
 toggleAdvanced():void{
  this.advanced.update(value=>!value);
  if(!this.advanced()&&this.step()==='architecture')this.step.set('plan');
  this.clearConsent();
 }
 providerName():string{return this.provider()==='claude'?'Claude Code':this.provider()==='opencode'?'OpenCode':'Codex';}
 canEditSources():boolean{return !this.pending()&&!this.running()&&(this.draft().sources?.length??0)<MAX_FACTORY_CONTEXT_SOURCES;}
 sourceLabel(source:FactoryContextSource):string{return source.kind==='link'?source.url:source.label;}
 private appendSource(source:FactoryContextSource):void{
  this.draft.update(draft=>({...draft,sources:[...(draft.sources??[]),source]}));
  this.changed();
 }
 addLink(event:Event):void{
  event.preventDefault();
  if(!this.canEditSources())return;
  const url=this.contextLink().trim();
  if(!validFactoryContextLink(url)){this.contextLinkError.set('Enter an HTTP or HTTPS link without credentials.');return;}
  if(this.draft().sources?.some(source=>source.kind==='link'&&source.url===url)){this.contextLinkError.set('This link is already in the brief.');return;}
  this.appendSource({kind:'link',url});
  this.contextLink.set('');
  this.contextLinkError.set('');
 }
 canChooseFolder():boolean{return !!this.bridge?.chooseContextFolder;}
 canDraftContext():boolean{
  return !!this.contextChat&&!this.pending()&&!this.running()&&
   (this.draft().sources??[]).filter(source=>source.kind!=='markdown').length<MAX_FACTORY_CONTEXT_SOURCES;
 }
 openContextChat():void{
  if(this.canDraftContext()){this.error.set('');this.contextChatOpen.set(true);}
 }
 closeContextChat():void{
  if(this.pending())return;
  this.contextChatOpen.set(false);this.error.set('');
 }
 attachContextDocument(markdown:string):void{
  if(!this.canDraftContext()||!this.contextChatOpen()||!this.state())return;
  const draft=copy(this.draft()),draftRevision=this.state()!.draftRevision;
  void this.action('Saving feature context',async(api,current)=>{
   if(!api.saveContextDocument)throw new Error('Context documents are unavailable.');
   const saved=await api.saveContextDocument({draft,draftRevision,markdown});
   if(current())this.contextChatOpen.set(false);
   return saved;
  },true);
 }
 addContextFolder():void{
  if(!this.canEditSources()||!this.canChooseFolder())return;
  void this.action('Choosing a folder',async(api,current)=>{
   const state=this.state()!;
   const folder=await api.chooseContextFolder?.();
   if(folder&&current()){
    if(this.draft().sources?.some(source=>source.kind==='folder'&&source.id===folder.id))throw new Error('This folder is already in the brief.');
    this.appendSource(folder);
   }
   return state;
  });
 }
 removeContextSource(index:number):void{
  if(this.pending()||this.running())return;
  this.draft.update(draft=>({...draft,sources:draft.sources?.filter((_,i)=>i!==index)??[]}));
  this.changed();
 }
 planningElapsed():string{
  return elapsedTime(this.planningClock()-(this.planningSince()??0));
 }
 lastProviderActivity(timestamp:number,now=this.planningClock()):string{
  const seconds=Math.floor((now-timestamp)/1000);
  return seconds<5?'just now':`${seconds}s ago`;
 }
 lastRunActivity(timestamp:number):string{return this.lastProviderActivity(timestamp,Date.now());}
 showPlanningFeedback():boolean{
  return this.planningOnCurrentStep()||(this.planningStep()===this.step()&&!!this.planningError());
 }
 planningOnCurrentStep():boolean{return this.planningStep()===this.step()&&this.planningSince()!==null;}
 private resetPlanning():void{
  this.stopPlanningProgress();
  this.planningError.set('');
  this.planningStep.set('');
 }
 private stopPlanningProgress():void{
  if(this.planningTimer)clearTimeout(this.planningTimer);
  this.planningTimer=null;this.planningSince.set(null);this.planningProgress.set(null);
 }
 private async planAction(name:string,operation:(api:FactoryApi,current:()=>boolean)=>Promise<FactoryWorkspaceView>):Promise<void>{
  if(!this.bridge||this.pending())return;
  const api=this.bridge,context=this.context;
  let active=true;
  const started=Date.now();
  const current=()=>active&&this.valid(context);
  this.planningStep.set(this.step());
  this.planningError.set('');
  this.planningSince.set(started);this.planningClock.set(started);
  const tick=async()=>{
   if(!current())return;
   this.planningClock.set(Date.now());
   try{
    const progress=await api.planningProgress?.();
    if(current()&&progress)this.planningProgress.set(progress);
   }catch{/* The planning response reports failures. */}
   if(current())this.planningTimer=setTimeout(()=>void tick(),500);
  };
  this.planningTimer=setTimeout(()=>void tick(),250);
  try{
   await this.action(name,async(api,isCurrent)=>{
    const result=await operation(api,isCurrent);
    if(isCurrent()&&result.runState==='blocked')this.error.set(result.message);
    return result;
   },true);
  }finally{
   active=false;
   if(this.valid(context)){
    const error=this.error();
    this.planningError.set(error);
    if(error)this.error.set('');
    this.stopPlanningProgress();
   }
  }
 }
 canGeneratePlan():boolean{
  return !!this.state()&&!this.pending()&&!this.running()&&!this.invalidArguments().length
   &&this.provider()!=='opencode'&&this.providerReady()&&hasFactoryBrief(this.draft());
 }
 needsPlanDetails(task:FactoryTaskInput):boolean{
  return !task.title.trim()||!task.description.trim()||!task.acceptanceCriteria.length||!task.pathScope.length||!task.testCommandIds.length;
 }
 planNeedsDetails():boolean{return this.draft().tasks.some(task=>this.needsPlanDetails(task));}
 commandPreview(command:VerificationCommandDTO):string{
  return [command.executable,...command.args.map(arg=>/^[\w./:@=+-]+$/.test(arg)?arg:JSON.stringify(arg))].join(' ');
 }
 generatePlan(keepTasks=false):void{
  if(!this.canGeneratePlan()||keepTasks&&!this.draft().tasks.length)return;
  const draft=copy(this.draft()),kind=this.projectKind,provider=this.provider();
  const currentState=this.state()!, saveDraft=this.dirty()||!currentState.draftRevision;
  void this.planAction('Drafting the implementation plan',async(api,current)=>{
   const saved=saveDraft?await api.saveDraft(draft):currentState;
   if(!current())return saved;
   const result=await api.generate({stage:'implementation-plan',kind,keepTasks,draftRevision:saved.draftRevision,provider,
    instruction:keepTasks?'Complete the edited tasks and their verification. Use the per-task comments to clarify the work.':'Draft an implementation plan from the provided context.',
    consents:factoryPlanningConsents(provider)});
   if(current()&&result.runState!=='blocked')this.step.set('plan');
   return result;
  });
 }
 guidedStartReady():boolean{
  const draft=this.draft();
  return !!this.bridge?.approveAndStart&&!!this.state()&&!this.pending()&&!this.running()&&!this.invalidArguments().length
   &&this.providerReady()&&!!draft.title.trim()&&hasFactoryBrief(draft)&&!!draft.tasks.length&&!this.planNeedsDetails();
 }
 startingImplementation():boolean{return this.pending()==='Starting implementation';}
 approveAndStart():void{
  if(!this.guidedStartReady())return;
  const draft=copy(this.draft()),provider=this.provider(),currentState=this.state()!,saveDraft=this.dirty();
  const consents=[...factoryPlanningConsents(provider),'workspace-write' as const];
  if(provider==='opencode')consents.push('opencode-private-server');
  void this.action('Starting implementation',async(api,current)=>{
   const saved=saveDraft?await api.saveDraft(draft):currentState;
   if(!current())return saved;
   const result=await api.approveAndStart!({draftRevision:saved.draftRevision,provider,consents,maxTaskAttempts:this.attempts(),maxRunMs:this.runMs()});
   if(current()){
    if(result.approval)this.step.set('run');
    else this.error.set(result.message);
   }
   return result;
  },true);
 }
 editPlan():void{
  if(!this.state()||this.pending()||this.running()||this.invalidArguments().length)return;
  if(!this.state()?.approval){this.step.set('plan');return;}
  const draft=copy(this.draft());
  void this.action('Opening editable plan',async(api,current)=>{
   const saved=await api.saveDraft(draft);
   if(current())this.step.set('plan');
   return saved;
  },true);
 }
 addCommand():void{let n=this.draft().commands.length+1;while(this.draft().commands.some(c=>c.commandId===`check${n}`))n++;this.draft.update(d=>({...d,commands:[...d.commands,{commandId:`check${n}`,executable:'',args:[],cwdRelative:'.',timeoutMs:60000,stdoutBytes:1048576,stderrBytes:1048576,environmentKeys:[]}]}));this.changed();}
 editCommand(index:number,field:keyof VerificationCommandDTO,event:Event,kind:'text'|'number'|'lines'|'args'='text'):void{
  const text=this.text(event);if(kind==='args')this.argumentTexts.update(v=>({...v,[index]:text}));this.changed();
  try{const value=kind==='number'?Number(text):kind==='lines'?text.split('\n').map(v=>v.trim()).filter(Boolean):kind==='args'?text?text.split('\n').map(line=>{const arg:unknown=JSON.parse(line);if(typeof arg!=='string')throw Error('Each argument must be a JSON string on its own line');return arg;}):[]:text;
   this.draft.update(d=>({...d,commands:d.commands.map((c,i)=>i===index?{...c,[field]:value}:c)}));if(kind==='args')this.invalidArguments.update(v=>v.filter(i=>i!==index));if(!this.invalidArguments().length)this.error.set('');
  }catch(e){this.invalidArguments.update(v=>v.includes(index)?v:[...v,index]);this.error.set(this.message(e));}
 }
 commandArgs(command:VerificationCommandDTO,index:number):string{return this.argumentTexts()[index]??command.args.map(arg=>JSON.stringify(arg)).join('\n');}
 removeCommand(index:number):void{this.draft.update(d=>({...d,commands:d.commands.filter((_,i)=>i!==index)}));this.argumentTexts.update(v=>Object.fromEntries(Object.entries(v).filter(([i])=>Number(i)!==index).map(([i,t])=>[Number(i)>index?Number(i)-1:Number(i),t])));this.invalidArguments.update(v=>v.filter(i=>i!==index).map(i=>i>index?i-1:i));this.changed();}
 approve():void{if(!this.approvalReady())return;void this.action('Approving plan',api=>api.approve({draftRevision:this.state()!.draftRevision,provider:this.provider(),consents:[...this.consents()],maxTaskAttempts:this.attempts(),maxRunMs:this.runMs()}));}
 generate():void{if(!this.consentReady()||this.dirty()||this.running()||!['requirements','architecture','plan'].includes(this.step()))return;void this.planAction('Generating',api=>api.generate({stage:this.step() as 'requirements'|'architecture'|'plan',instruction:this.instruction(),provider:this.provider(),consents:[...this.consents()]}));}
 start():void{if(this.startReady())void this.action('Starting run',api=>api.start());}
 stop():void{if(this.running())void this.action('Stopping — waiting for native confirmation',api=>api.stop());}
 readonly selectedReview=signal<FactoryReviewView|null>(null);readonly selectedId=signal('');readonly reviewLoading=signal(false);readonly artifactLoading=signal(false);readonly artifact=signal<FactoryArtifactView|null>(null);readonly file=signal<FactoryChangedFile|null>(null);readonly tab=signal('code');readonly comment=signal('');readonly reviewGroups=['unreviewed','accepted','changesrequested'] as const;
 reviews(decision:string){return this.state()?.reviews.filter(r=>r.decision===decision)||[];}
 groupLabel(decision:string):string{return decision==='unreviewed'?'Unreviewed':decision==='accepted'?'Accepted':'Changes requested';}
 currentDecision():string{return this.state()?.reviews.find(r=>r.id===this.selectedId())?.decision||'unreviewed';}
 decisionLabel():string{return this.currentDecision()==='accepted'?'Approved':this.currentDecision()==='changesrequested'?'Changes requested':'Awaiting review';}
 fileName(path:string):string{return path.slice(path.lastIndexOf('/')+1);}
 fileDirectory(path:string):string{return path.slice(0,Math.max(0,path.lastIndexOf('/')));}
 showRevisionChanges():void{
  const file=this.file()??this.selectedReview()?.changes[0];
  if(file)this.selectFile(file);
  else this.chooseTab('code');
 }
 async openRevision(id:string):Promise<void>{
  const api=this.bridge;if(!api||this.pending())return;
  const context=this.context,request=++this.reviewRequest,workspace=this.state()?.workspaceId;
  this.artifactRequest++;this.artifactLoading.set(false);this.selectedId.set(id);this.selectedReview.set(null);this.artifact.set(null);
  this.file.set(null);this.comment.set('');this.tab.set('code');this.reviewLoading.set(true);this.error.set('');
  try{
   const value=await api.readRevision(id);
   if(!this.valid(context)||request!==this.reviewRequest)return;
   const root=this.state()?.repositoryRoot;
   if(!root||value.revision.id!==id||value.revision.scope.workspaceId!==workspace||value.revision.scope.canonicalRoot!==root)throw Error('Saved revision does not match this workspace.');
   this.selectedReview.set(value);
   if(this.reviewInWorkspace&&this.step()==='review'){
    this.revisionOpened.emit(root);
    if(value.changes[0])this.selectFile(value.changes[0]);
    requestAnimationFrame(()=>document.getElementById('factory-creation-review-title')?.focus());
   }
  }catch(e){if(this.valid(context)&&request===this.reviewRequest)this.error.set(this.message(e));}
  finally{if(this.valid(context)&&request===this.reviewRequest)this.reviewLoading.set(false);}
 }
 returnToQueue():void{this.selectStep('review');this.returnedToQueue.emit();}
 chooseTab(tab:string):void{this.tab.set(tab);this.artifactRequest++;this.artifact.set(null);this.artifactLoading.set(false);}
 openWorkspaceArtifact(id:string):void{this.clearEvidence();void this.readArtifact(id);}
 formatArgs(args:readonly string[]):string{return JSON.stringify(args,null,2);}
 selectFile(file:FactoryChangedFile):void{this.tab.set('code');this.file.set(file);void this.readArtifact(file.patchArtifactId);}
 async readArtifact(id:string):Promise<void>{if(!this.bridge)return;const view=this.selectedReview();const allowed=view?[...view.revision.artifactIds,...view.artifacts.map(a=>a.id),...view.changes.flatMap(c=>[c.patchArtifactId,c.beforeSourceId,c.afterSourceId].filter((s):s is string=>!!s))]:this.state()?.artifacts.map(a=>a.id)||[];if(!allowed.includes(id)){this.error.set('Artifact is not part of the selected immutable revision.');return;}const context=this.context,request=++this.artifactRequest,revisionId=this.selectedId(),workspace=this.state()?.workspaceId,api=this.bridge;this.artifact.set(null);this.artifactLoading.set(true);this.error.set('');try{const value=view?.patches?.find(p=>p.record.id===id)??await api.readArtifact(id);if(!this.valid(context)||request!==this.artifactRequest||revisionId!==this.selectedId())return;if(value.record.id!==id||value.record.scope.workspaceId!==workspace||value.record.scope.canonicalRoot!==this.state()?.repositoryRoot)throw Error('Artifact does not match this workspace.');if(new TextEncoder().encode(value.content).length>1048576)throw Error('Artifact exceeds the 1 MiB display limit.');this.artifact.set(value);}catch(e){if(this.valid(context)&&request===this.artifactRequest)this.error.set(this.message(e));}finally{if(this.valid(context)&&request===this.artifactRequest)this.artifactLoading.set(false);}}
 documentArtifacts(){return this.selectedReview()?.artifacts.filter(a=>this.tab()==='diagrams'?a.kind==='mermaid':this.tab()==='documents'?a.kind==='markdown':true)||[];}
 patchLines():{text:string;kind:string}[]{return (this.artifact()?.content||'').split('\n').map(text=>({text,kind:text.startsWith('@@')?'hunk':text.startsWith('+')&&!text.startsWith('+++')?'addition':text.startsWith('-')&&!text.startsWith('---')?'deletion':'context'}));}
 decide(decision:'accepted'|'changesrequested'):void{const revisionId=this.selectedId();if(!revisionId||!this.selectedReview()||this.pending())return;void this.action('Saving review decision',api=>api.review({revisionId,decision,comment:this.comment()}));}
 rework():void{const id=this.selectedId();if(!id||this.running()||this.pending())return;void this.action('Queuing rework',api=>api.rework(id));}
}
