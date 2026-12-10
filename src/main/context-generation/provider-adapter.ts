import {isAbsolute} from 'node:path';
import type {GenerationProvider} from '../../shared/context-generation';
import type {NativeGenerationAdapter} from './native';
import {providerBoundaries,runTextGeneration} from './process';

/** Main-only executable resolution, independent from Agent Review PTYs and sessions. */
export async function createProviderManagedAdapter(options:{root:string;scratch:string;resolve(provider:GenerationProvider):Promise<string|null>}):Promise<NativeGenerationAdapter>{
 if(!isAbsolute(options.root)||!isAbsolute(options.scratch))throw Error('Invalid native generation directories');
 const commands=new Map<GenerationProvider,string>();
 for(const provider of providerBoundaries){const command=await options.resolve(provider.id);if(command&&isAbsolute(command))commands.set(provider.id,command);}
 let closed=false;const active=new Set<{controller:AbortController;work:Promise<string>}>();
 return {
  providers:providerBoundaries.map(p=>({...p,available:commands.has(p.id),reason:commands.has(p.id)?p.reason:'CLI executable unavailable. Install/sign in with this provider in its normal CLI, then retry. No credential cache is read by Rift.'})),
  async run(provider,input,signal,model,onActivity,nativeRoot,jsonSchema){
   if(closed)throw Error('Context generator disposed');const executable=commands.get(provider);if(!executable)throw Error('Provider CLI unavailable');
   const controller=new AbortController(),abort=()=>controller.abort();signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
   const work=runTextGeneration({provider,model,onActivity,jsonSchema,executable,root:nativeRoot??options.root,...(nativeRoot?{privateComparisonRoot:true as const}:{}),scratch:options.scratch},input,controller.signal);const entry={controller,work};active.add(entry);
   try{return await work}finally{active.delete(entry);signal.removeEventListener('abort',abort)}
  },
  async dispose(){closed=true;const owned=[...active];for(const e of owned)e.controller.abort();await Promise.allSettled(owned.map(e=>e.work));}
 };
}
