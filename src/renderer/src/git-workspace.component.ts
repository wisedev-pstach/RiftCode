import {Component,ChangeDetectionStrategy,Input,Output,EventEmitter,signal,computed,OnDestroy,OnChanges,SimpleChanges} from '@angular/core';
import {SearchableSelectComponent} from './searchable-select.component';
import type {GitWorkspaceApi,GitWorkspaceState,GitAction,GitOperationReceipt,GitChangedPath} from '../../shared/git-workspace';
let instance=0;
@Component({selector:'rift-git-workspace',standalone:true,imports:[SearchableSelectComponent],templateUrl:'./git-workspace.component.html',changeDetection:ChangeDetectionStrategy.OnPush})
export class GitWorkspaceComponent implements OnDestroy,OnChanges {
 private api?:GitWorkspaceApi;private key='';private epoch=0;private serial=0;private readonly namespace=`git-ui-${++instance}-${Date.now()}`;private active:string|null=null;
 @Input() set bridge(value:GitWorkspaceApi|undefined){if(value!==this.api){this.invalidate();this.api=value;}}
 @Input() set contextKey(value:string){if(value!==this.key){this.invalidate();this.key=value;this.selected.set([]);this.message.set('');this.instruction.set('');this.branchId.set('');this.remoteId.set('');this.handoff.set('');}}
 @Input() agentReady=false;
 @Input() repositoryBranch='';
 @Output() readonly insertRequest=new EventEmitter<string>();
 @Output() readonly openAgent=new EventEmitter<void>();
 readonly operations:GitAction['kind'][]=['commit','checkout','fetch','pull','push','merge'];
 readonly operation=signal<GitAction['kind']>('commit');readonly instruction=signal('');readonly handoff=signal('');
 readonly preview=computed(()=>{const s=this.state(),kind=this.operation();const branch=s?.branches.find(b=>b.id===this.branchId())?.name;const remote=s?.remotes.find(r=>r.id===(this.remoteId()||s.remotes[0]?.id));return [
 'Git operation request (not executed)',`Operation: ${kind}`,`Observed current branch: ${s?.branch??'unknown'}`,
 `Requested destination: ${kind==='pull'?s?.pullFrom??'not configured':kind==='push'?s?.upstream??'not configured':kind==='checkout'||kind==='merge'?branch??'not selected':kind==='fetch'?remote?.name??'not selected':'current branch'}`,
 `Selected files: ${JSON.stringify(this.selected())}`,`Commit message: ${JSON.stringify(this.message())}`,
 'This is a local-state preview, not a guarantee of current Git status. Recheck status, index, HEAD and destination before acting.',
 'Constraints: existing local branch checkout only; refuse dirty/staged checkout or merge; no auto-stash. Commit selected files only; preserve unrelated staged changes and partial staging or refuse safely. Normal configured-upstream push only. Fetch configured remote only, no prune. Pull the configured upstream only with a clean worktree and fast-forward only. Merge fast-forward only. No force, reset, clean, stash, amend, rebase, or automatic conflict resolution. Keep hooks, signing and provider approvals. Ask before expanding scope.',
 'No operation was executed by this handoff. User must explicitly press Enter in the provider CLI. Never stop Agent or Review automatically.',`Instruction: ${this.instruction()}`].join('\n');});
 insert(){if(!this.agentReady)return;this.insertRequest.emit(this.preview());this.handoff.set('Handed to Agent as context only. Not submitted; press Enter yourself in the provider CLI when ready.');}
 async copy(){try{await window.rift.copyText(this.preview());this.handoff.set('Request copied. No Git operation executed.');}catch(e){this.error.set(String(e));}}
 @Output() readonly refreshed=new EventEmitter<void>();
 readonly state=signal<GitWorkspaceState|null>(null);readonly open=signal(false);readonly busy=signal(false);readonly error=signal('');readonly receipt=signal<GitOperationReceipt|null>(null);readonly pending=signal<GitAction|null>(null);
 readonly tab=signal('Changes');readonly selected=signal<string[]>([]);readonly message=signal('');readonly branchId=signal('');readonly remoteId=signal('');
 readonly blocked=computed(()=>this.busy() || !!this.state()?.busyReason);
 readonly eligible=computed(()=>this.state()?.partial?[]:this.state()?.changes.filter(file=>!this.ineligibleReason(file))??[]);
 readonly selectedCount=computed(()=>this.eligible().filter(file=>this.selected().includes(file.path)).length);
 readonly allSelected=computed(()=>this.eligible().length>0&&this.selectedCount()===this.eligible().length);
 readonly mixedSelected=computed(()=>this.selectedCount()>0&&!this.allSelected());
 ineligibleReason(file:GitChangedPath){return this.state()?.partial?'Unsupported repository state; use CLI.':file.untracked?'Stage new files explicitly or use CLI.':file.staged&&file.unstaged?'Preserve partial staging; use CLI.':'';}
 toggleAll(checked:boolean){if(this.blocked())return;this.selected.set(checked?this.eligible().map(file=>file.path):[]);}
 private acceptState(state:GitWorkspaceState){const old=this.state();if(!old||old.scope.repositoryToken!==state.scope.repositoryToken||old.scope.comparisonToken!==state.scope.comparisonToken)this.selected.set([]);this.state.set({...state});const eligible=new Set(this.eligible().map(file=>file.path));this.selected.update(paths=>paths.filter(path=>eligible.has(path)));}
 readonly dirty=computed(()=>!!this.state()?.changes.length);
 readonly branchChoices=computed(()=>this.state()?.branches.map(b=>({value:b.id,label:b.name}))??[]);
 readonly currentId=computed(()=>this.state()?.branches.find(b=>b.current)?.id??null);
 readonly confirmation=computed(()=>{const a=this.pending(),s=this.state();return a?.kind==='checkout'?`Checkout ${s?.branches.find(b=>b.id===a.branchId)?.name}`:a?.kind==='pull'?`Pull ${s?.pullFrom} → ${s?.branch}`:a?.kind==='push'?`Push ${s?.branch} → ${s?.upstream}`:a?.kind==='merge'?`Fast-forward ${s?.branches.find(b=>b.id===a.branchId)?.name} → ${s?.branch}`:'';});
 ngOnChanges(changes:SimpleChanges){if(this.api&&(changes['bridge']||changes['contextKey']))void this.load();}
 private id(){return `${this.namespace}-${++this.serial}`;}
 private invalidate(){this.epoch++;const id=this.active;if(id&&this.api)void this.api.cancel({requestId:id}).catch(()=>{});this.active=null;this.busy.set(false);this.state.set(null);this.selected.set([]);this.pending.set(null);this.receipt.set(null);this.error.set('');}
 openControls(){this.open.set(true);if(!this.busy()&&(!this.state()||this.state()?.busyReason))void this.load(true);}
 async load(preserveNotice=false){
  const api=this.api;if(!api||this.busy())return;
  this.pending.set(null);this.receipt.set(null);
  const epoch=this.epoch,id=this.id();this.active=id;this.busy.set(true);
  try{
   // A previous view may still be releasing its Git process after cancellation.
   // Only retry inspection. Mutations always need a new user action.
   for(let attempt=0;;attempt++){
    const result=await api.load({requestId:id});
    if(epoch!==this.epoch)return;
    if(result.ok){if(!preserveNotice)this.error.set('');this.acceptState(result.value);return;}
    if(result.code!=='busy'||attempt===3){this.state.set(null);this.error.set(result.message);return;}
    await new Promise(resolve=>setTimeout(resolve,100*2**attempt));
    if(epoch!==this.epoch)return;
   }
  }catch(e){if(epoch===this.epoch){this.state.set(null);this.error.set(String(e));}}
  finally{if(epoch===this.epoch){this.active=null;this.busy.set(false);}}
 }
 checkout(branchId:string){if(branchId===this.currentId())return;this.open.set(true);this.pending.set({kind:'checkout',branchId});this.error.set(this.state()?.changes.length?'Dirty or staged changes: checkout requires a clean working tree. No auto-stash.':'');}
 close(){this.open.set(false);this.pending.set(null);if(this.busy()){this.invalidate();this.error.set('Cancellation requested. The operation may already have completed; reload to verify. Nothing is claimed reverted.');}}
 prepare(action:GitAction){this.pending.set(action);this.error.set('');if((action.kind==='merge'||action.kind==='pull'||action.kind==='checkout')&&this.dirty())this.error.set('Dirty or staged changes: a clean working tree is required. No auto-stash.');}
 confirm(){const action=this.pending();if(!action||this.blocked())return;if((action.kind==='checkout'||action.kind==='merge'||action.kind==='pull')&&this.dirty())return;void this.execute(action);}
 fetch(){const remoteId=this.remoteId()||this.state()?.remotes[0]?.id;if(remoteId)void this.execute({kind:'fetch',remoteId});}
 merge(){if(this.branchId())this.prepare({kind:'merge',branchId:this.branchId()});}
 toggle(path:string,checked:boolean){if(this.blocked()||!this.eligible().some(file=>file.path===path))return;this.selected.update(paths=>checked?[...new Set([...paths,path])]:paths.filter(p=>p!==path));}
 commit(){const paths=this.eligible().filter(file=>this.selected().includes(file.path)).map(file=>file.path),message=this.message();if(paths.length>100){this.error.set('Select at most 100 files per commit · native safety limit');return;}if(!paths.length||!message.trim()){this.error.set('Select files and enter an explicit commit message.');return;}void this.execute({kind:'commit',paths:[...paths],message});}
 async execute(action:GitAction){const api=this.api,state=this.state();if(!api||!state||this.blocked())return;const epoch=this.epoch,id=this.id();this.active=id;this.busy.set(true);this.receipt.set(null);this.error.set('');this.pending.set(null);try{const r=await api.execute({requestId:id,scope:state.scope,stateToken:state.stateToken,action});if(epoch!==this.epoch)return;if(!r.ok){this.error.set(r.message);return;}const receipt=r.value;if(receipt.kind!==action.kind||receipt.state.scope.repositoryToken!==state.scope.repositoryToken||receipt.state.scope.comparisonToken!==state.scope.comparisonToken){this.state.set(null);this.receipt.set(null);this.error.set('Unexpected or stale result. Reload to verify repository state.');return;}this.state.set(receipt.state);this.receipt.set(receipt);this.selected.set([]);if(action.kind==='commit')this.message.set('');this.refreshed.emit();}catch(e){if(epoch===this.epoch)this.error.set(`Operation outcome unverified: ${String(e)}. Reload before retrying.`);}finally{if(epoch===this.epoch){this.active=null;this.busy.set(false);}}}
 ngOnDestroy(){this.invalidate();}
}
