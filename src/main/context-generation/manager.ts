import type {ContextBinding} from '../context-manager';
import type {NativeGenerationService} from './native';
interface Options {getBinding():ContextBinding|null;create(binding:ContextBinding):Promise<NativeGenerationService>}
/**
 * Generation consent belongs to a single native epoch, not merely a root.
 * Exception: while a service is running or holding an analysis for acceptance, a working-tree refresh of the
 * same repository and comparison (same lifetime) keeps that service, so the run finishes instead of being
 * aborted. The next request after it is done gets a service for the fresh snapshot.
 */
export class GenerationManager {
 private queue:Promise<unknown>=Promise.resolve();private service:NativeGenerationService|null=null;private epoch:string|null=null;private lifetime:string|null=null;private key:string|null=null;private version=0;private acquisition:Promise<NativeGenerationService>|null=null;
 constructor(private options:Options){}
 private serial<T>(work:()=>Promise<T>):Promise<T>{const result=this.queue.then(work);this.queue=result.catch(()=>{});return result;}
 private async cleanup(){if(this.service){await this.service.dispose();this.service=null;}}
 private sameLifetime(binding:ContextBinding):boolean{return !!this.service&&this.key===binding.key&&binding.lifetime!==undefined&&this.lifetime===binding.lifetime;}
 invalidate():Promise<void>{this.version++;this.epoch=null;this.lifetime=null;this.key=null;this.acquisition=null;return this.serial(()=>this.cleanup());}
 existing():Promise<NativeGenerationService>{const binding=this.options.getBinding();if(!this.service||!binding||(this.epoch!==binding.epoch&&!this.sameLifetime(binding)))return Promise.reject(Error('Generation progress unavailable'));return Promise.resolve(this.service);}
 current():Promise<NativeGenerationService>{
  const binding=this.options.getBinding();if(!binding)return Promise.reject(Error('Context generation workspace unavailable'));
  if(this.epoch===binding.epoch&&this.acquisition)return this.acquisition;
  if(this.sameLifetime(binding)&&this.acquisition&&this.service?.busy?.())return this.acquisition;
  const version=++this.version;this.epoch=binding.epoch;this.lifetime=binding.lifetime??null;this.key=binding.key;
  const check=()=>{const now=this.options.getBinding();if(version!==this.version||now?.key!==binding.key||(binding.lifetime!==undefined?now?.lifetime!==binding.lifetime:now?.epoch!==binding.epoch))throw Error('Context generation lifetime changed');};
  const result=this.serial(async()=>{await this.cleanup();check();const service=await this.options.create(binding);this.service=service;try{check()}catch(e){await this.cleanup();throw e}return service});
  this.acquisition=result;void result.catch(()=>{if(this.acquisition===result)this.acquisition=null});return result;
 }
}
