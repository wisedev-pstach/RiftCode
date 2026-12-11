import {randomUUID} from 'node:crypto';
import {AsyncLocalStorage} from 'node:async_hooks';
import {realpath} from 'node:fs/promises';
import type {RepositorySnapshot} from '../../shared/contracts';
import type {RemoteContextApi,RemoteResult,RemoteErrorCode,RemoteScope,RemoteRequest,RemoteSnapshot,RemoteConnection} from '../../shared/remote-context';
import type {RemoteDriver} from './driver-api';
import {RemoteStore,remoteCacheKey} from './store';
import {hash} from '../context/io';
// Each driver's awaited callbacks inherit the initiating request fence, not a
// mutable global epoch shared by concurrent operations or later comparisons.
const driverScope=new AsyncLocalStorage<()=>void>();
export function remoteDriverIsCurrent(isCurrent:()=>boolean):boolean{
 try{if(!isCurrent())return false;driverScope.getStore()?.();return true}catch{return false}
}
export interface RemoteServiceOptions {userData:string;getRepository:()=>{snapshot:RepositorySnapshot;epoch:string};driver:RemoteDriver;isCurrent?:()=>boolean}
export interface ManagedRemoteService extends RemoteContextApi {dispose():Promise<void>}
class Fault extends Error {constructor(readonly code:RemoteErrorCode){super('Remote Context '+code+'.')}}
const fail=(code:RemoteErrorCode):never=>{throw new Fault(code)};
const clone=<T>(value:T):T=>structuredClone(value);
const fingerprint=(s:RepositorySnapshot)=>[s.comparisonId,s.targetBranch,s.startRevision,s.endRevision,s.includeUntracked];
const messages:Record<RemoteErrorCode,string>={invalid:'Invalid remote Context request.',stale:'Remote Context workspace changed.',cancelled:'Remote Context request cancelled.',timeout:'Remote Context request timed out.',unavailable:'Remote Context is unavailable. Retry the action.',unsupported:'This source or capability is unsupported.','auth-required':'Authorization is required.','configuration-changed':'Connection configuration changed. Import it again.'};
export async function createRemoteContextService(options:RemoteServiceOptions):Promise<ManagedRemoteService>{
 const {driver}=options;const bindingRoot=options.getRepository().snapshot.root;const root=await realpath(bindingRoot);
 const store=await RemoteStore.create(options.userData,root);
 let disposed=false,disposing:Promise<void>|null=null;let generation=0;
 let scope:RemoteScope={repositoryToken:randomUUID(),comparisonToken:randomUUID()};let epoch='';let cacheKey='';let sources:RemoteSnapshot[]=[];let connections:RemoteConnection[]=[];
 const requests=new Map<string,{controller:AbortController;done:Promise<unknown>}>();const busy=new Set<string>();let queue:Promise<unknown>=Promise.resolve();
 const current=()=>{if(disposed||options.isCurrent?.()===false)fail('stale');const value=options.getRepository();if(value.snapshot.root!==bindingRoot)fail('stale');return value};
 const capture=()=>{const value=current();return {epoch:value.epoch,key:remoteCacheKey(root,fingerprint(value.snapshot))}};
 const serial=<T>(work:()=>Promise<T>)=>{const next=queue.then(work);queue=next.catch(()=>{});return next};
 // Connection IDs are immutable driver generations. The durable driver registry is
 // the global allowlist, including caches belonging to other roots/comparisons.
 // Quarantine in memory; do not delete private last-good files or unrelated data.
 const refreshRegistry=async(guard:()=>void)=>{const values=await driver.describe();guard();connections=clone(values);sources=sources.filter(s=>connections.some(c=>c.id===s.connectionId));};
 const synchronize=async()=>{const c=capture();if(epoch!==c.epoch){epoch=c.epoch;scope={repositoryToken:scope.repositoryToken,comparisonToken:randomUUID()};}
  if(cacheKey!==c.key){const data=await store.read(c.key);if(capture().epoch!==c.epoch)fail('stale');sources=data;cacheKey=c.key;await refreshRegistry(()=>{if(capture().epoch!==c.epoch)fail('stale')});}return c};
 const request=<T>(input:{requestId:string;scope?:RemoteScope},work:(guard:()=>void,signal:AbortSignal,onTimeout:(cleanup:(guard:()=>void)=>Promise<void>)=>void)=>Promise<T>):Promise<RemoteResult<T>>=>{
  if(typeof input?.requestId!=='string'||requests.has(input.requestId)||requests.size>=8)return Promise.resolve({ok:false,requestId:input?.requestId??'',code:'invalid',message:messages.invalid});
  const controller=new AbortController();let timedOut=false;let timeoutCleanup:((guard:()=>void)=>Promise<void>)|null=null;let captured:ReturnType<typeof capture>;
  try{captured=capture()}catch{return Promise.resolve({ok:false,requestId:input.requestId,code:'stale',message:messages.stale})}
  const lifetimeGuard=()=>{if(capture().epoch!==captured.epoch||capture().key!==captured.key)fail('stale')};
  const guard=()=>{if(controller.signal.aborted)fail(timedOut?'timeout':'cancelled');lifetimeGuard()};
  const timer=setTimeout(()=>{timedOut=true;controller.abort()},60000);
  const done=(async():Promise<RemoteResult<T>>=>{try{
   await serial(synchronize);guard();
   if(input.scope&&(input.scope.repositoryToken!==scope.repositoryToken||input.scope.comparisonToken!==scope.comparisonToken))fail('stale');
   const value=await driverScope.run(guard,()=>work(guard,controller.signal,cleanup=>{timeoutCleanup=cleanup}));guard();return {ok:true,requestId:input.requestId,scope:clone(scope),value:clone(value)};
  }catch(error){try{guard()}catch(fence){error=fence}const codes=Object.keys(messages);const code=controller.signal.aborted?(timedOut?'timeout':'cancelled'):(codes.includes((error as Fault)?.code)?(error as Fault).code:'unavailable');return {ok:false,requestId:input.requestId,code,message:messages[code]}}finally{clearTimeout(timer);requests.delete(input.requestId)}})();
  requests.set(input.requestId,{controller,done});
  const aborted=new Promise<RemoteResult<T>>(resolve=>{controller.signal.addEventListener('abort',()=>{
   clearTimeout(timer);if(timedOut&&timeoutCleanup)void timeoutCleanup(lifetimeGuard).catch(()=>{});const code=timedOut?'timeout':'cancelled';resolve({ok:false,requestId:input.requestId,code,message:messages[code]});
  },{once:true})});
  return Promise.race([done,aborted]);
 };
 const publish=(transform:(current:RemoteSnapshot[])=>RemoteSnapshot[],guard:()=>void)=>serial(async()=>{await refreshRegistry(guard);guard();const next=transform(sources);const publicationGuard=()=>{guard();if(next.some(s=>!connections.some(c=>c.id===s.connectionId)))fail('stale')};await store.write(cacheKey,next,publicationGuard);publicationGuard();sources=next});
 const connection=(id:string)=>connections.find(c=>c.id===id)??fail('invalid');
 const source=(id:string)=>sources.find(s=>s.id===id)??fail('invalid');
 const updateConnection=(value:RemoteConnection)=>{connections=connections.filter(c=>c.id!==value.id).concat(clone(value));return value};
 const connectionAction=(input:RemoteRequest&{connectionId:string},action:'connect'|'authorize')=>request(input,async(guard,signal)=>{
  connection(input.connectionId);if(busy.has(input.connectionId))fail('invalid');busy.add(input.connectionId);
  try{const value=await driver[action](input.connectionId,signal);guard();return updateConnection(value)}finally{busy.delete(input.connectionId)}
 });
 const api:ManagedRemoteService={
  load:input=>request(input,async guard=>{await refreshRegistry(guard);return {connections,sources}}),
  importConnections:input=>request(input,async(guard,signal)=>{const values=await driver.importConnections(input.provider,signal);guard();await refreshRegistry(guard);return values}),
  addHttpConnection:input=>request(input,async(guard,signal)=>{const value=await driver.addHttpConnection(input.label,input.endpoint,signal);guard();return updateConnection(value)}),
  addAzureCliConnection:input=>request(input,async(guard,signal)=>{const value=await driver.addAzureCliConnection(signal);guard();return updateConnection(value)}),
  connect:input=>connectionAction(input,'connect'),authorize:input=>connectionAction(input,'authorize'),
  fetch:input=>request(input,async(guard,signal,onTimeout)=>{
   connection(input.connectionId);const old=input.sourceId===null?null:source(input.sourceId);
   if(old&&(old.connectionId!==input.connectionId||old.url!==input.url))fail('invalid');
   const scopeGuard=guard;guard=()=>{scopeGuard();if(!connections.some(c=>c.id===input.connectionId)||old&&!sources.some(s=>s.id===old.id))fail('stale')};
   const identity=old?.id??input.connectionId+'\0'+input.url;
   if(busy.has(identity))fail('invalid');busy.add(identity);
   if(old)onTimeout(lifetimeGuard=>publish(current=>current.map(s=>s.id===old.id?{...s,lastAttemptAt:Date.now(),lastError:'Remote refresh timed out.'}:s),()=>{lifetimeGuard();if(!sources.some(s=>s.id===old.id)||!connections.some(c=>c.id===input.connectionId))fail('stale')}));
   try{
    let document;
    try{document=await driver.fetch(input.connectionId,input.url,signal);guard();
    if(!document||!['confluence','azure-devops'].includes(document.family)||document.url!==input.url||typeof document.body!=='string'||!document.body.trim()||Buffer.byteLength(document.body)>256*1024||typeof document.title!=='string'||document.title.length>4096||(document.version!==null&&(typeof document.version!=='string'||document.version.length>4096))||typeof document.partial!=='boolean')fail('unavailable');
    }catch(error){guard();if(old){const now=Date.now();await publish(current=>current.map(s=>s.id===old.id?{...s,lastAttemptAt:now,lastError:'Remote refresh failed.'}:s),guard)}throw error}
    const now=Date.now();const value:RemoteSnapshot={id:old?.id??randomUUID(),connectionId:input.connectionId,family:document.family,url:document.url,title:document.title,body:document.body,version:document.version,partial:document.partial,included:old?.included??false,fetchedAt:now,lastAttemptAt:now,lastError:null,contentHash:hash(document.body)};
    await serial(async()=>{await refreshRegistry(guard);guard();if(old)value.included=source(old.id).included;const next=sources.filter(s=>s.id!==value.id).concat(value);if(next.length>8||next.reduce((n,s)=>n+Buffer.byteLength(s.body),0)>2*1024*1024)fail('unavailable');const publicationGuard=()=>{guard();if(next.some(s=>!connections.some(c=>c.id===s.connectionId)))fail('stale')};await store.write(cacheKey,next,publicationGuard);publicationGuard();sources=next});return value;
   }finally{busy.delete(identity)}
  }),
  setIncluded:input=>request(input,async guard=>{if(typeof input.included!=='boolean')fail('invalid');source(input.sourceId);let value!:RemoteSnapshot;await publish(current=>{value={...source(input.sourceId),included:input.included};return current.map(s=>s.id===value.id?value:s)},guard);return value}),
  removeSource:input=>request(input,async guard=>{source(input.sourceId);await publish(current=>current.filter(s=>s.id!==input.sourceId),guard);return null}),
  forgetConnection:input=>request(input,async(guard,signal)=>{connection(input.connectionId);await driver.forget(input.connectionId,signal);guard();await refreshRegistry(guard);await publish(current=>current.filter(s=>s.connectionId!==input.connectionId),guard);guard();connections=connections.filter(c=>c.id!==input.connectionId);return null}),
  cancel:async input=>{requests.get(input.requestId)?.controller.abort()},
  dispose:()=>{if(disposing)return disposing;disposed=true;generation++;for(const r of requests.values())r.controller.abort();disposing=(async()=>{await driver.dispose();await Promise.allSettled([...requests.values()].map(r=>r.done));await queue})();void disposing.catch(()=>{disposing=null});return disposing}
 };
 return api;
}
