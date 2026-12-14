import {isAbsolute} from 'node:path';
import type {GenerationProvider} from '../../shared/context-generation';
import type {NativeGenerationAdapter} from './native';
import {providerBoundaries,runTextGeneration} from './process';
import {WarmSessionPool} from './warm-session';
import {remoteDocsFor} from './remote-docs';

/** Main-only executable resolution, independent from Agent Review PTYs and sessions. */
export async function createProviderManagedAdapter(options:{root:string;scratch:string;resolve(provider:GenerationProvider):Promise<string|null>;/** Let Claude briefings read linked docs through the user's connected documentation MCP servers. */remoteDocs?:boolean}):Promise<NativeGenerationAdapter>{
 if(!isAbsolute(options.root)||!isAbsolute(options.scratch))throw Error('Invalid native generation directories');
 const commands=new Map<GenerationProvider,string>();
 for(const provider of providerBoundaries){const command=await options.resolve(provider.id);if(command&&isAbsolute(command))commands.set(provider.id,command);}
 let closed=false;const active=new Set<{controller:AbortController;work:Promise<string>}>();const warm=new WarmSessionPool();
 return {
  providers:providerBoundaries.map(p=>({...p,available:commands.has(p.id),reason:commands.has(p.id)?p.reason:'CLI executable unavailable. Install/sign in with this provider in its normal CLI, then retry. No credential cache is read by Rift.'})),
  async run(provider,input,signal,model,onActivity,nativeRoot,jsonSchema,fast,freshSession){
   if(closed)throw Error('Context generator disposed');const executable=commands.get(provider);if(!executable)throw Error('Provider CLI unavailable');
   const controller=new AbortController(),abort=()=>controller.abort();signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
   const remoteDocs=!fast&&provider==='claude'&&options.remoteDocs?await remoteDocsFor(executable):null;
   const work=runTextGeneration({provider,model,onActivity,jsonSchema,...(remoteDocs?{remoteDocs}:{}),...(fast?{fast:true as const,warm:freshSession?undefined:warm}:{}),executable,root:nativeRoot??options.root,...(nativeRoot?{privateComparisonRoot:true as const}:{}),scratch:options.scratch},input,controller.signal);const entry={controller,work};active.add(entry);
   try{return await work}finally{active.delete(entry);signal.removeEventListener('abort',abort)}
  },
  /** Start the reusable file-explanation session ahead of the first request. Sends nothing to a model. */
  async prewarm(provider,model){if(closed||provider!=='claude')return;const executable=commands.get(provider);if(!executable)return;await runTextGeneration({provider,model,fast:true,warm,prewarm:true,executable,scratch:options.scratch},'',new AbortController().signal).catch(()=>{});},
  async dispose(){closed=true;await warm.dispose();const owned=[...active];for(const e of owned)e.controller.abort();await Promise.allSettled(owned.map(e=>e.work));}
 };
}
