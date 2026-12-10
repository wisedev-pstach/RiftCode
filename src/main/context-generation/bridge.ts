import {generationMethods,generationChannel,type ContextGenerationApi} from '../../shared/context-generation';
import {validateGenerationRequest} from './requests';
interface GenerationRegistration {
 handle(channel:string,handler:(event:unknown,...args:unknown[])=>Promise<unknown>):void;
 /** Reject foreign WebContents/frame, and return a captured document/root/comparison lifetime fence. */
 authorize(event:unknown):()=>void;
 /** Native-owned scoped service; never resolve executable, credentials or root from request fields. */
 service():Promise<ContextGenerationApi>;
 progressService?():Promise<ContextGenerationApi>;
}
export function registerGenerationHandlers(registration:GenerationRegistration):void {
 for(const method of generationMethods)registration.handle(generationChannel(method),async(event,...args)=>{
  const check=registration.authorize(event);check();if(args.length!==1)throw Error('Invalid generation argument count');validateGenerationRequest(method,args[0]);
  const service=await (method==='progress'&&registration.progressService?registration.progressService():registration.service());check();const result=await (service[method] as (input:any)=>Promise<unknown>)(args[0]);check();return result;
 });
}
