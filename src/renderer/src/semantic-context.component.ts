import {Component,ChangeDetectionStrategy,Input,Output,EventEmitter,signal,computed,effect,OnDestroy} from '@angular/core';
import type {ContextScope} from '../../shared/context-workspace';
import type {ContextGenerationApi,GenerationPlan,GeneratedContext,GenerationProvider,GenerationState,ContextEvidence} from '../../shared/context-generation';
import {validGenerationModel} from '../../shared/context-generation';
import {ContextRoleComponent,ContextClaimComponent} from './context-semantic-parts.component';
@Component({selector:'rift-semantic-context',standalone:true,imports:[ContextRoleComponent,ContextClaimComponent],changeDetection:ChangeDetectionStrategy.OnPush,templateUrl:'./semantic-context.component.html',styles:[`
:host{display:block;min-width:0}.configuration{display:grid;grid-template-columns:minmax(110px,1fr) minmax(140px,1.4fr);gap:8px}.configuration label{margin:4px 0}.analysis-controls{border-bottom:1px solid var(--ws-line);padding-bottom:12px;margin-bottom:16px}.analysis-controls .actions{margin:8px 0}.disclosure{font-size:11px;color:var(--ws-muted);line-height:1.5}*{box-sizing:border-box}h2{font-size:16px;line-height:1.4;margin:4px 0 10px;font-weight:600}h3{font-size:11px;letter-spacing:.03em;color:var(--ws-muted);margin:20px 0 6px;font-weight:600}p{line-height:1.65;margin:8px 0;overflow-wrap:anywhere}.muted,.provenance{color:var(--ws-muted);font-size:11px}.provenance{line-height:1.7}.setup{padding:8px 0 18px}.setup-icon{width:28px;height:28px;color:var(--ws-accent);margin-bottom:14px}.actions{display:flex;gap:7px;flex-wrap:wrap;margin:14px 0}button,select,input[type=text]{font:inherit;color:inherit;background:var(--ws-surface);border:1px solid var(--ws-line);border-radius:4px;padding:7px 9px;min-height:30px;cursor:pointer}button:hover{background:var(--ws-hover)}button:focus-visible,select:focus-visible,input:focus-visible{outline:2px solid var(--ws-accent);outline-offset:2px}button:disabled{opacity:.45;cursor:default}.primary{border-color:var(--ws-accent)}label{display:block;margin:12px 0;line-height:1.6}label select,label input[type=text]{display:block;margin-top:5px;width:100%}label input[type=text]{margin-right:0;cursor:text}input{margin-right:7px}.consent{border-top:1px solid var(--ws-line);padding-top:16px}.notice{border-left:2px solid var(--ws-accent);padding:7px 10px;background:var(--ws-hover);font-size:11px}details{border-bottom:1px solid var(--ws-line);padding:10px 0}summary{cursor:pointer;line-height:1.6;min-height:28px}ul,ol{padding-left:20px}li{line-height:1.6;overflow-wrap:anywhere}.file-title{display:flex;align-items:center;gap:7px;flex-wrap:wrap}.file-title button{min-width:0;overflow-wrap:anywhere;text-align:left;border:0;padding-left:0}.path{font-size:11px;color:var(--ws-muted);overflow-wrap:anywhere}.preview{border-left:2px solid var(--ws-accent);padding-left:12px}.order-row{display:flex;gap:6px;align-items:center;margin:6px 0}.order-row button{border:0;text-align:left;overflow-wrap:anywhere}.unknown{color:var(--ws-muted)}
`]} )
export class SemanticContextComponent implements OnDestroy {
 @Input() set api(value:ContextGenerationApi|undefined){this.apiValue.set(value);}readonly apiValue=signal<ContextGenerationApi|undefined>(undefined);
 @Input() set scope(value:ContextScope|null){this.scopeValue.set(value);}readonly scopeValue=signal<ContextScope|null>(null);
 @Input() view:'briefing'|'file'='briefing';@Input() selectedPath:string|null=null;
 @Output() readonly progressChange=new EventEmitter<string>();
 readonly hasSelected=(file:{path:string})=>file.path===this.selectedPath;
 @Input() sources:{id:string;label:string}[]=[];@Input() hasBackground=false;
 @Output() readonly addSources=new EventEmitter<void>();@Output() readonly navigate=new EventEmitter<ContextEvidence>();@Output() readonly acceptedChange=new EventEmitter<GeneratedContext|null>();
 readonly state=signal<GenerationState|null>(null);readonly preview=signal<GeneratedContext|null>(null);readonly plan=signal<GenerationPlan|null>(null);readonly preparing=signal(false);readonly busy=signal(false);readonly error=signal('');readonly provider=signal<GenerationProvider>('claude');readonly model=signal('');
 readonly displayed=computed(()=>this.preview()??this.state()?.accepted??null);readonly providerInfo=computed(()=>this.state()?.providers.find(p=>p.id===this.provider()));
 private readonly requestNamespace=crypto.randomUUID();private epoch=0;private acceptedRevision=0;private serial=0;private pending:string|null=null;private disposed=false;
 constructor(){try{const last=JSON.parse(localStorage.getItem('rift:context-analysis-selection')??'null');if(last&&['claude','codex','opencode'].includes(last.provider)){this.provider.set(last.provider);if(validGenerationModel(last.model))this.model.set(last.model);}}catch{}effect(()=>this.progressChange.emit(this.preparing()?'Preparing scope':this.busy()?'Analysing context':''));effect(()=>{const api=this.apiValue(),scope=this.scopeValue();this.invalidate();this.state.set(null);this.preview.set(null);this.plan.set(null);this.error.set('');this.acceptedChange.emit(null);if(api&&scope)void this.reload();});}
 private invalidate(){this.epoch++;if(this.pending)void this.apiValue()?.cancel({requestId:this.pending}).catch(()=>{});this.pending=null;this.busy.set(false);this.preparing.set(false);}
 async reload(){const api=this.apiValue(),scope=this.scopeValue(),epoch=this.epoch,revision=this.acceptedRevision;if(!api||!scope)return;try{const state=await api.load({scope});if(this.disposed||epoch!==this.epoch||revision!==this.acceptedRevision)return;this.state.set(state);this.acceptedChange.emit(state.accepted);}catch(e){if(epoch===this.epoch&&revision===this.acceptedRevision)this.error.set('Saved agent context is unavailable. Your manual Sources and code review are unchanged.');}}
 decline(){if(this.pending)void this.apiValue()?.cancel({requestId:this.pending}).catch(()=>{});this.epoch++;this.pending=null;this.busy.set(false);this.preparing.set(false);this.plan.set(null);}
 changeConfiguration(){this.decline();}
 changeProvider(value:GenerationProvider){this.changeConfiguration();this.provider.set(value);this.model.set('');}
 changeModel(value:string){this.changeConfiguration();this.model.set(value);}
 async analyse(){
  const api=this.apiValue(),scope=this.scopeValue();if(!api||!scope||this.preparing()||this.busy())return;
  if(this.model()&&!validGenerationModel(this.model())){this.error.set('Enter a model ID or alias, or leave blank for the CLI default.');return;}
  const epoch=this.epoch;this.acceptedRevision++;this.preparing.set(true);this.error.set('');
  try{
   try{localStorage.setItem('rift:context-analysis-selection',JSON.stringify({provider:this.provider(),model:this.model()}));}catch{}
   const plan=await api.prepare({scope,provider:this.provider(),...(this.model()?{model:this.model()}:{}),allSources:true,sourceIds:[],includeBackground:true});
   if(epoch!==this.epoch)return;this.plan.set(plan);this.preparing.set(false);this.busy.set(true);
   const id=`semantic-${this.requestNamespace}-${++this.serial}`;this.pending=id;
   const result=await api.generate({scope,planId:plan.id,requestId:id,consent:true});
   if(epoch!==this.epoch)return;this.preview.set(result);
   // Analyse authorizes local persistence, never future prompt inclusion.
   const accepted=await api.accept({scope,previewId:result.id});
   if(epoch!==this.epoch)return;this.acceptedRevision++;this.preview.set(null);this.state.update(s=>({scope,accepted,outdated:false,providers:s?.providers??[]}));this.acceptedChange.emit(accepted);
  }catch(e){if(epoch===this.epoch){const message=e instanceof Error?e.message:'Analysis failed. Check your CLI login and retry.';this.error.set(message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'').slice(0,700));}}
  finally{if(epoch===this.epoch){this.pending=null;this.busy.set(false);this.preparing.set(false);}}
 }
 async include(event:Event){const box=event.target as HTMLInputElement,included=box.checked;box.checked=this.state()?.accepted?.included??false;const api=this.apiValue(),scope=this.scopeValue(),epoch=this.epoch;if(!api||!scope)return;try{const accepted=await api.setIncluded({scope,included});if(epoch!==this.epoch)return;this.acceptedRevision++;this.state.update(s=>s?{...s,accepted}:s);this.acceptedChange.emit(accepted);}catch{if(epoch===this.epoch)this.error.set('Future-prompt inclusion was not saved. Nothing changed.');}}
 timestamp(time:number){return new Date(time).toLocaleString();}
 ngOnDestroy(){this.disposed=true;this.invalidate();this.progressChange.emit('');}
}
