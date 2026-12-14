import type {ContextBinding} from '../context-manager';
import type {ManagedRemoteService,RemoteServiceOptions} from './service';
interface Options {userData:string;getBinding:()=>ContextBinding|null;create:(options:Omit<RemoteServiceOptions,'driver'>&{ownCleanup:(cleanup:()=>Promise<void>)=>void})=>Promise<ManagedRemoteService>}
/** Root/renderer ownership differs from the changing comparison request epoch. */
export class RemoteContextManager {
 private pendingCleanup:(()=>Promise<void>)|null=null;
 private queue:Promise<unknown>=Promise.resolve();private service:ManagedRemoteService|null=null;private key:string|null=null;private version=0;private acquisition:Promise<ManagedRemoteService>|null=null;
 constructor(private readonly options:Options){}
 private enqueue<T>(work:()=>Promise<T>):Promise<T>{const result=this.queue.then(work);this.queue=result.catch(()=>{});return result}
 private async cleanup(){if(this.service){await this.service.dispose();this.service=null}if(this.pendingCleanup){await this.pendingCleanup();this.pendingCleanup=null}}
 invalidate():Promise<void>{this.version++;this.key=null;this.acquisition=null;return this.enqueue(()=>this.cleanup())}
 current():Promise<ManagedRemoteService>{
  const binding=this.options.getBinding();if(!binding)return Promise.reject(Error('Remote Context workspace is unavailable.'));
  if(this.key===binding.key&&this.acquisition)return this.acquisition;
  const version=++this.version;this.key=binding.key;
  const isCurrent=()=>version===this.version&&this.options.getBinding()?.key===binding.key;
  const getRepository=()=>{if(!isCurrent())throw Error('Remote Context workspace changed.');const current=this.options.getBinding()!;return {snapshot:current.snapshot,epoch:current.epoch}};
  const result=this.enqueue(async()=>{
   await this.cleanup();if(!isCurrent())throw Error('Remote Context workspace changed.');
   let service:ManagedRemoteService;
   try{service=await this.options.create({userData:this.options.userData,getRepository,isCurrent,ownCleanup:cleanup=>{this.pendingCleanup=cleanup}})}
   catch(error){await this.cleanup();throw error}
   this.service=service;this.pendingCleanup=null;
   if(!isCurrent()){await this.cleanup();throw Error('Remote Context workspace changed.')}return service;
  });this.acquisition=result;void result.catch(()=>{if(this.acquisition===result)this.acquisition=null});return result;
 }
}
