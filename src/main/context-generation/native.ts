import {lstatSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import type {ContextApi} from '../../shared/context-workspace';
import type {ContextGenerationApi,GenerationProvider,GenerationState} from '../../shared/context-generation';
import type {ContextBinding} from '../context-manager';
import {createGenerationService} from './service';
import {createBundleReader} from './bundle';
import {createRevisionReader} from './revision-reader';
import {GenerationStore} from './store';
export interface NativeGenerationAdapter {
 providers:GenerationState['providers'];
 run(provider:GenerationProvider,input:string,signal:AbortSignal,model?:string,onActivity?:(event:import('../../shared/context-generation').GenerationActivity)=>void):Promise<string>;
 dispose?():Promise<void>;
}
export interface NativeGenerationOptions {
 userData:string;binding:ContextBinding;getBinding():ContextBinding|null;
 local():Promise<ContextApi>;
 sources():Promise<{id:string;label:string;body:string}[]>;
 background():Promise<string>;
 adapter?:NativeGenerationAdapter;
}
export interface NativeGenerationService extends ContextGenerationApi {dispose():Promise<void>}
export async function createNativeGenerationService(options:NativeGenerationOptions):Promise<NativeGenerationService>{
 const binding=options.binding;let closed=false;const rootIdentity=lstatSync(binding.snapshot.root);
 const guard=()=>{const current=options.getBinding();if(closed||!current||current.key!==binding.key||current.epoch!==binding.epoch)throw Error('Context generation scope is stale');const root=lstatSync(binding.snapshot.root);if(!root.isDirectory()||root.isSymbolicLink()||root.dev!==rootIdentity.dev||root.ino!==rootIdentity.ino)throw Error('Context generation repository identity changed');};
 guard();const local=await options.local();guard();const discovered=await local.discover({requestId:'generation-native-'+randomUUID()});guard();if(!discovered.ok)throw Error('Native Context scope unavailable');const scope=discovered.scope;
 const snapshot=structuredClone(binding.snapshot);
 const readCode=await createRevisionReader(snapshot,guard);guard();
 const store=await GenerationStore.open(options.userData,snapshot.root,[snapshot.comparisonId,snapshot.targetBranch,snapshot.startRevision,snapshot.endRevision,snapshot.includeUntracked],guard);guard();
 const pending=new Set<Promise<unknown>>();
 const providers=options.adapter?.providers??(['claude','codex','opencode'] as const).map(id=>({id,available:false,reason:'Native provider-managed generation adapter is not configured. Existing CLI login does not authorize this operation.'}));
 const capture=async(selection:Parameters<ContextGenerationApi['prepare']>[0],signal:AbortSignal)=>{
  guard();const sources=selection.allSources||selection.sourceIds.length?await options.sources():[];guard();
  const background=selection.includeBackground?await options.background():'';guard();
  const reader=createBundleReader({current:()=>{guard();return {scope,label:snapshot.comparisonLabel??snapshot.comparisonId,paths:snapshot.files.map(f=>f.path),excludedPaths:snapshot.files.filter(f=>f.binary).map(f=>f.path)}},readCode,codeProvenance:path=>{const file=snapshot.files.find(f=>f.path===path)!;return file.status==='deleted'?{revision:snapshot.startRevision,side:'preimage'}:snapshot.endRevision?{revision:snapshot.endRevision,side:'end'}:{revision:null,side:'working-tree'}},sources:()=>sources,background:()=>background});
  const result=await reader.capture(selection,signal);guard();return result;
 };
 const assertEvidence=async(selection:Parameters<ContextGenerationApi['prepare']>[0],bundle:import('./service').GenerationBundle)=>{guard();const available=selection.allSources||selection.sourceIds.length?await options.sources():[];guard();const sources=(selection.allSources?available:selection.sourceIds.map(id=>{const source=available.find(s=>s.id===id);if(!source)throw Error('Context source was removed');return source;}));const background=selection.includeBackground?await options.background():'';guard();if(JSON.stringify({sources,background})!==JSON.stringify({sources:bundle.sources,background:bundle.background}))throw Error('Provided Context evidence changed or was removed; approve a new scope');};
 const core=createGenerationService({assertEvidence,currentScope:()=>{guard();return scope},capture,
  describe:async selection=>{const b=await capture(selection,new AbortController().signal);return {scope:b.scope,fingerprint:b.fingerprint,label:b.label,skippedFiles:b.skippedFiles,files:b.files.map(f=>({path:f.path,...(f.provenance?{provenance:f.provenance}:{}),bytes:Buffer.byteLength(f.body),lines:f.body.split('\n').length})),sources:b.sources.map(s=>({id:s.id,label:s.label,bytes:Buffer.byteLength(s.body)})),backgroundBytes:Buffer.byteLength(b.background)}},
  run:async(provider,input,signal,model,onActivity)=>{guard();if(!options.adapter||!providers.some(p=>p.id===provider&&p.available))throw Error('Native provider-managed generation adapter unavailable');const work=options.adapter.run(provider,input,signal,model,onActivity);pending.add(work);try{const value=await work;guard();return value}finally{pending.delete(work)}},
  persist:async (value,check)=>{const valid=()=>{guard();check?.();};valid();await store.write(value,valid);valid()},load:async requested=>{guard();const value=await store.read(requested,guard);guard();return value},providers,
  // No comparison/source pre-read on load. A reloaded last-good has unverified freshness.
  loadedOutdated:()=>true
 });
 let disposing:Promise<void>|null=null;
 const tracked = <A extends unknown[],R>(method:(...args:A)=>Promise<R>) => (...args:A):Promise<R> => {
  const work=method(...args);pending.add(work);void work.then(()=>pending.delete(work),()=>pending.delete(work));return work;
 };
 return {progress:tracked(core.progress!),load:tracked(core.load),prepare:tracked(core.prepare),generate:tracked(core.generate),accept:tracked(core.accept),setIncluded:tracked(core.setIncluded),cancel:tracked(core.cancel),dispose(){if(disposing)return disposing;closed=true;core.dispose();disposing=(async()=>{await options.adapter?.dispose?.();await Promise.allSettled([...pending])})();void disposing.catch(()=>{disposing=null});return disposing;}};
}
