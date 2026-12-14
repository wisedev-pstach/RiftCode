import type {ContextApi} from '../shared/context-workspace';
import type {RepositorySnapshot} from '../shared/contracts';
export interface ManagedContextService extends ContextApi {generationEvidence?:import('./context/service').ContextService['generationEvidence'];dispose():Promise<void>}
export interface ContextBinding {key:string;epoch:string;snapshot:RepositorySnapshot;
 /** Like epoch, but unchanged by working-tree refreshes of the same repository and comparison.
  * Long Context analyses are fenced on this so an edit during a run does not discard it. */
 lifetime?:string}
export interface ContextFactoryOptions {
 userData:string;
 getRepository:()=>{snapshot:RepositorySnapshot;epoch:string};
 chooseReference:(kind:'file'|'directory')=>Promise<string|null>;
 isCurrent:()=>boolean;
}
interface Options {
 userData:string;
 getBinding:()=>ContextBinding|null;
 create:(options:ContextFactoryOptions)=>Promise<ManagedContextService>;
 chooseReference:(kind:'file'|'directory')=>Promise<string|null>;
}
/** Lazy, serialized ownership. Failed cleanup remains owned and is retried. */
export class ContextManager {
 private queue:Promise<unknown>=Promise.resolve();
 private service:ManagedContextService|null=null;
 private key:string|null=null;
 private version=0;
 private acquisition:Promise<ManagedContextService>|null=null;
 constructor(private readonly options:Options){}
 private enqueue<T>(work:()=>Promise<T>):Promise<T>{
  const result=this.queue.then(work);this.queue=result.catch(()=>{});return result;
 }
 private async cleanup():Promise<void>{
  if(this.service){await this.service.dispose();this.service=null;}
 }
 invalidate():Promise<void>{
  this.version++;this.key=null;this.acquisition=null;
  return this.enqueue(()=>this.cleanup());
 }
 current():Promise<ManagedContextService>{
  const binding=this.options.getBinding();
  if(!binding)return Promise.reject(new Error('Context workspace is unavailable. Open a repository first.'));
  if(this.key===binding.key&&this.acquisition)return this.acquisition;
  const version=++this.version;this.key=binding.key;
  const isCurrent=()=>version===this.version&&this.options.getBinding()?.key===binding.key;
  const getRepository=()=>{
   if(!isCurrent())throw new Error('Context workspace changed.');
   const current=this.options.getBinding()!;return {snapshot:current.snapshot,epoch:current.epoch};
  };
  const result=this.enqueue(async()=>{
   await this.cleanup();
   if(!isCurrent())throw new Error('Context workspace changed.');
   const service=await this.options.create({userData:this.options.userData,isCurrent,getRepository,chooseReference:async kind=>{
    const epoch=getRepository().epoch;
    const selected=await this.options.chooseReference(kind);
    if(getRepository().epoch!==epoch)throw new Error('Context workspace changed during selection.');
    return selected;
   }});
   this.service=service;
   if(!isCurrent()){await this.cleanup();throw new Error('Context workspace changed.');}
   return service;
  });
  this.acquisition=result;
  void result.catch(()=>{if(this.acquisition===result)this.acquisition=null;});
  return result;
 }
}
