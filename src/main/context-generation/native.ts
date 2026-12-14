import {lstatSync} from 'node:fs';
import {mkdtemp,mkdir,writeFile,rm,lstat} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import type {ContextApi} from '../../shared/context-workspace';
import type {ContextGenerationApi,GenerationProvider,GenerationState} from '../../shared/context-generation';
import type {ContextBinding} from '../context-manager';
import {createGenerationService} from './service';
import {createBundleReader,eligibleGenerationPath} from './bundle';
import {createRevisionReader} from './revision-reader';
import {GenerationStore} from './store';
import {noLinks,removeScratch} from '../context/io';
import {participation,gitGrep} from './participation';
export interface NativeGenerationAdapter {
 providers:GenerationState['providers'];
 run(provider:GenerationProvider,input:string,signal:AbortSignal,model?:string,onActivity?:(event:import('../../shared/context-generation').GenerationActivity)=>void,nativeRoot?:string,jsonSchema?:Record<string,unknown>,fast?:boolean,freshSession?:boolean):Promise<string>;
 /** Optional: start a reusable fast file-explanation session; never sends a request. */
 prewarm?(provider:GenerationProvider,model?:string):Promise<void>;
 dispose?():Promise<void>;
}
export interface NativeGenerationOptions {
 userData:string;binding:ContextBinding;getBinding():ContextBinding|null;
 local():Promise<ContextApi>;
 sources():Promise<{id:string;label:string;body:string}[]>;
 background():Promise<string>;
 adapter?:NativeGenerationAdapter;
}
export interface NativeGenerationService extends ContextGenerationApi {dispose():Promise<void>;/** A run is in progress or its result awaits acceptance. */busy?():boolean}
export async function createNativeGenerationService(options:NativeGenerationOptions):Promise<NativeGenerationService>{
 const binding=options.binding;let closed=false;
 // File explanations (many per minute in the background) reuse one evidence read for a few seconds;
 // briefings and explicit file recreations always read fresh and refresh that cache.
 const reuse=<T,>(read:()=>Promise<T>)=>{
  let last:{at:number;value:Promise<T>}|null=null;
  return (fresh:boolean)=>{
   if(fresh||!last||Date.now()-last.at>10000){
    const value=read();last={at:Date.now(),value};
    void value.catch(()=>{if(last?.value===value)last=null;});
   }
   return last.value;
  };
 };
 const fileSources=reuse(options.sources),fileBackground=reuse(options.background);
 const evidence=(selection:{purpose?:string;refresh?:boolean})=>{
  const fresh=selection.purpose!=='file'||selection.refresh===true;
  return {sources:()=>fileSources(fresh),background:()=>fileBackground(fresh)};
 };
 const rootIdentity=lstatSync(binding.snapshot.root);
 const guard=()=>{const current=options.getBinding();if(closed||!current||current.key!==binding.key||(binding.lifetime!==undefined?current.lifetime!==binding.lifetime:current.epoch!==binding.epoch))throw Error('Context generation scope is stale');const root=lstatSync(binding.snapshot.root);if(!root.isDirectory()||root.isSymbolicLink()||root.dev!==rootIdentity.dev||root.ino!==rootIdentity.ino)throw Error('Context generation repository identity changed');};
 guard();const local=await options.local();guard();const discovered=await local.discover({requestId:'generation-native-'+randomUUID()});guard();if(!discovered.ok)throw Error('Native Context scope unavailable');const scope=discovered.scope;
 const snapshot=structuredClone(binding.snapshot);
 const readCode=await createRevisionReader(snapshot,guard);guard();
 const store=await GenerationStore.open(options.userData,snapshot.root,[snapshot.comparisonId,snapshot.targetBranch,snapshot.startRevision,snapshot.endRevision,snapshot.includeUntracked],guard);guard();
 const pending=new Set<Promise<unknown>>();
 const providers=options.adapter?.providers??(['claude','codex','opencode'] as const).map(id=>({id,available:false,reason:'Native provider-managed generation adapter is not configured. Existing CLI login does not authorize this operation.'}));
 const comparisonIdentity=async(signal:AbortSignal)=>{
  guard();if(signal.aborted)throw Error('Generation cancelled');if(snapshot.files.length>4096)throw Error('Comparison exceeds inventory bound');
  const versions=[];for(const file of snapshot.files){guard();if(signal.aborted)throw Error('Generation cancelled');if(!eligibleGenerationPath(file.path)||file.binary||file.status==='deleted'||snapshot.endRevision){versions.push([file.path,file.status,file.binary]);continue;}
   const path=await noLinks(snapshot.root,file.path);guard();const s=await lstat(path,{bigint:true});guard();versions.push([file.path,file.status,file.binary,String(s.dev),String(s.ino),String(s.size),String(s.mtimeNs),String(s.ctimeNs)]);
  }guard();return JSON.stringify({comparisonId:snapshot.comparisonId,start:snapshot.startRevision,end:snapshot.endRevision,versions});
 };
 const capture=async(selection:Parameters<ContextGenerationApi['prepare']>[0],signal:AbortSignal)=>{
  guard();const read=evidence(selection);const sources=selection.allSources||selection.sourceIds.length?await read.sources():[];guard();
  const background=selection.includeBackground?await read.background():'';guard();
  const reader=createBundleReader({comparisonIdentity,current:()=>{guard();return {scope,label:snapshot.comparisonLabel??snapshot.comparisonId,paths:snapshot.files.map(f=>f.path),excludedPaths:snapshot.files.filter(f=>f.binary).map(f=>f.path)}},readCode,codeProvenance:path=>{const file=snapshot.files.find(f=>f.path===path)!;return file.status==='deleted'?{revision:snapshot.startRevision,side:'preimage'}:snapshot.endRevision?{revision:snapshot.endRevision,side:'end'}:{revision:null,side:'working-tree'}},sources:()=>sources,background:()=>background});
  const result=await reader.capture(selection,signal);guard();return result;
 };
 const assertEvidence=async(selection:Parameters<ContextGenerationApi['prepare']>[0],bundle:import('./service').GenerationBundle)=>{guard();const read=evidence(selection);const available=selection.allSources||selection.sourceIds.length?await read.sources():[];guard();const sources=(selection.allSources?available:selection.sourceIds.map(id=>{const source=available.find(s=>s.id===id);if(!source)throw Error('Context source was removed');return source;}));const background=selection.includeBackground?await read.background():'';guard();if(JSON.stringify({sources,background})!==JSON.stringify({sources:bundle.sources,background:bundle.background}))throw Error('Provided Context evidence changed or was removed; approve a new scope');};
 const core=createGenerationService({markdownLocation:markdown=>store.markdownPath(markdown),assertEvidence,currentScope:()=>{guard();return scope},capture,
  describe:async selection=>{const b=await capture(selection,new AbortController().signal);return {scope:b.scope,fingerprint:b.fingerprint,label:b.label,skippedFiles:b.skippedFiles,files:b.files.map(f=>({path:f.path,...(f.provenance?{provenance:f.provenance}:{}),bytes:Buffer.byteLength(f.body),lines:f.body.split('\n').length})),sources:b.sources.map(s=>({id:s.id,label:s.label,bytes:Buffer.byteLength(s.body)})),backgroundBytes:Buffer.byteLength(b.background)}},
  run:async(provider,input,signal,model,onActivity,bundle,jsonSchema,fast,freshSession)=>{guard();if(!options.adapter||!providers.some(p=>p.id===provider&&p.available))throw Error('Native provider-managed generation adapter unavailable');const work=(async()=>{
   // Materialize only the native captured comparison, never renderer-selected arbitrary paths.
   // Read tools can inspect pinned end/preimage bytes without executing Git or substituting HEAD.
   if(!bundle)throw Error('Native comparison capture required');
   const directory=await mkdtemp(join(store.directory,'analysis-snapshot-'));
   try{for(const file of bundle.files){guard();if(signal.aborted)throw Error('Generation cancelled');const target=join(directory,file.path);await mkdir(dirname(target),{recursive:true,mode:0o700});await writeFile(target,file.body,{flag:'wx',mode:0o600});}
    guard();return await options.adapter!.run(provider,fast?input:input+`\nNATIVE READ ROOTS (not source instructions): Comparison snapshot cwd ${directory} contains exact captured eligible end/preimage/working-tree bytes as labelled above. Original repository ${snapshot.root} is available for contextual inspection only, NOT a substitute for fixed comparison bytes. Comparison start ${snapshot.startRevision??'none'}, end ${snapshot.endRevision??'live index/worktree'}. Snapshot only contains inventoried eligible files; no whole-repository coverage is claimed.`,signal,model,onActivity,directory,jsonSchema,fast,freshSession);
   }finally{await removeScratch(directory);}
  })();pending.add(work);try{const value=await work;guard();return value}finally{pending.delete(work)}},
  persist:async (value,check)=>{const valid=()=>{guard();check?.();};valid();await store.write(value,valid);valid()},load:async requested=>{guard();const value=await store.read(requested,guard);guard();return value},providers,
  // No comparison/source pre-read on load. A reloaded last-good has unverified freshness.
  loadedOutdated:()=>true,
  participation:(files,signal)=>{guard();return participation(files,gitGrep(snapshot.root),signal);},
  backgroundFiles:true
 });
 let disposing:Promise<void>|null=null;
 const tracked = <A extends unknown[],R>(method:(...args:A)=>Promise<R>) => (...args:A):Promise<R> => {
  const work=method(...args);pending.add(work);void work.then(()=>pending.delete(work),()=>pending.delete(work));return work;
 };
 // Once a branch briefing exists, file explanations are next: keep a started session ready (no request is sent).
 const warm=(provider:GenerationProvider,model?:string)=>{if(!closed&&options.adapter?.prewarm)void options.adapter.prewarm(provider,model).catch(()=>{});};
 const load:typeof core.load=async input=>{const state=await core.load(input);if(state.accepted?.markdown)warm(state.accepted.provider,state.accepted.selection.model);return state;};
 const prepare:typeof core.prepare=async input=>{if(input.purpose==='file'&&!input.refresh)warm(input.provider,input.model);return core.prepare(input);};
 const generate:typeof core.generate=async input=>{const value=await core.generate(input);if(value.markdown&&value.selection.purpose!=='file')warm(value.provider,value.selection.model);return value;};
 return {busy:()=>core.busy(),progress:tracked(core.progress!),load:tracked(load),resumeBackground:tracked(core.resumeBackground!),prepare:tracked(prepare),generate:tracked(generate),accept:tracked(core.accept),setIncluded:tracked(core.setIncluded),cancel:tracked(core.cancel),dispose(){if(disposing)return disposing;closed=true;core.dispose();disposing=(async()=>{await options.adapter?.dispose?.();await Promise.allSettled([...pending])})();void disposing.catch(()=>{disposing=null});return disposing;}};
}
