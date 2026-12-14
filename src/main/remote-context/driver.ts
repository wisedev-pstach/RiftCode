import path from 'node:path';
import {randomUUID} from 'node:crypto';
import type {RemoteConnection} from '../../shared/remote-context';
import type {RemoteDriver,RemoteDriverOptions} from './driver-api';
import {boundedFile,fault,fingerprint,privateWrite} from './driver-io';
import {connectionDto,endpoint,selectedServers,savedConnections,assertAzureOrganization,type SavedConnection,type ServerConfig} from './connections';
import {openSession,type Session} from './transport';
import {pageCall,parseSource,schemaCall} from './read-plan';
import {normalize,rawData} from './normalize';
import {oauthOwner} from './oauth';
import {azureToken,azureRead} from './azure-cli';

export async function createRemoteDriver(options:RemoteDriverOptions & {testNetwork?:typeof fetch;testAzExecutable?:string;testOperationTimeoutMs?:number}):Promise<RemoteDriver>{
 const store=path.join(options.userData,'remote-context-connections.json');
 let saved:SavedConnection[]=[],disposed=false,busy=false;const sessions=new Map<string,Session>(),status=new Map<string,RemoteConnection['status']>();
 const controllers=new Set<AbortController>();const owners=new Map<string,Awaited<ReturnType<typeof oauthOwner>>>();
 const owner=async(id:string)=>{let o=owners.get(id);if(!o){o=await oauthOwner(id,options,saved.find(c=>c.id===id)?.endpoint);owners.set(id,o);}return o;};
 const check=(signal?:AbortSignal)=>{if(disposed||!options.isCurrent())throw fault('stale');if(signal?.aborted)throw fault('cancelled');};
 try{const text=await boundedFile(store,256*1024);saved=savedConnections(JSON.parse(text));}catch(e){if((e as any)?.code!=='ENOENT')throw fault('unavailable','Saved connection metadata could not be loaded.');}
 const dto=(c:SavedConnection)=>connectionDto(c,status.get(c.id));
 const persist=async()=>{await privateWrite(store,JSON.stringify(saved));};
 const find=(id:string)=>{const c=saved.find(c=>c.id===id);if(!c)throw fault('invalid');return c;};
 const closeAll=async()=>{const all=[...sessions.values()];for(const id of sessions.keys())if(status.get(id)==='connected')status.set(id,'disconnected');sessions.clear();await Promise.all(all.map(s=>s.close()));};
 async function run<T>(signal:AbortSignal,fn:(s:AbortSignal,c:()=>void,commit:()=>void)=>Promise<T>,closeOnError=true):Promise<T>{
 check(signal);if(busy)throw fault('unavailable','Another connection operation is in progress.');busy=true;
 const controller=new AbortController();controllers.add(controller);const deadline=setTimeout(()=>controller.abort(),options.testOperationTimeoutMs??60000);deadline.unref();const combined=AbortSignal.any([signal,controller.signal]);const c=()=>check(combined);
 const timer=setInterval(()=>{if(!options.isCurrent())controller.abort();},25);timer.unref();
 let prior=JSON.stringify(saved);const commit=()=>{prior=JSON.stringify(saved);};
 try{const value=await fn(combined,c,commit);c();return value;}catch(e){if(closeOnError)await closeAll();const own=JSON.stringify(saved);saved=JSON.parse(prior);if(own!==prior){try{if(await boundedFile(store,256*1024)===own)await privateWrite(store,prior);}catch{throw fault('unavailable','Connection update rollback failed. Reopen Context before retrying.');}}check(signal);if(combined.aborted)throw fault('timeout');if((e as any)?.code&&['invalid','stale','cancelled','timeout','unsupported','configuration-changed','auth-required'].includes((e as any).code))throw e;throw fault('unavailable');}finally{clearTimeout(deadline);clearInterval(timer);controllers.delete(controller);busy=false;}
 }
 async function config(c:SavedConnection,guard:()=>void):Promise<ServerConfig>{
 if(c.file){const selected=await selectedServers(c.file,c.provider!);guard();if(selected.hash!==c.hash||!selected.servers[c.key!]){status.set(c.id,'configuration-changed');throw fault('configuration-changed');}return selected.servers[c.key!];}
 if(c.kind==='https')return {kind:'https',endpoint:c.endpoint};throw fault('unsupported');
 }
 const driver:RemoteDriver={
 async describe(){check();return saved.map(dto);},
 async importConnections(provider,signal){return run(signal,async(_s,guard,commit)=>{const file=await options.chooseConfigFile(provider);guard();if(!file)return [];
 const selected=await selectedServers(file,provider);guard();const added:SavedConnection[]=[],retired:SavedConnection[]=saved.filter(c=>c.file===file&&c.provider===provider&&!Object.hasOwn(selected.servers,c.key!));let next=saved.filter(c=>!retired.includes(c));
 for(const [key,c] of Object.entries(selected.servers)){
 const existing=saved.find(x=>x.file===file&&x.key===key&&x.provider===provider);
 const unchanged=existing&&existing.hash===selected.hash&&existing.kind===c.kind&&existing.endpoint===c.endpoint;
 const item:SavedConnection={id:unchanged?existing.id:randomUUID(),label:`${provider} MCP ${added.length+1}`,provider,kind:c.kind,file,key,hash:selected.hash,...(c.endpoint?{endpoint:c.endpoint}:{})};
 if(existing&&!unchanged)retired.push(existing);next=next.filter(x=>x.id!==existing?.id);next.push(item);added.push(item);
 }
 if(next.length>64)throw fault('invalid');await privateWrite(store,JSON.stringify(next));saved=next;commit();
 for(const old of retired){await sessions.get(old.id)?.close();sessions.delete(old.id);await (owners.get(old.id)??await oauthOwner(old.id,options,old.endpoint)).forget();owners.delete(old.id);status.delete(old.id);}
 guard();return added.map(dto);},false);},
 async addHttpConnection(label,url,signal){return run(signal,async(_s,guard)=>{endpoint(url);if(typeof label!=='string'||!label.trim()||label.length>100||/[\x00-\x1f]/.test(label))throw fault('invalid');if(saved.length>=64)throw fault('invalid');const item:SavedConnection={id:randomUUID(),label,provider:null,kind:'https',endpoint:url};saved.push(item);await persist();guard();return dto(item);});},
 async addAzureCliConnection(signal){return run(signal,async(_s,guard)=>{if(saved.length>=64)throw fault('invalid');const item:SavedConnection={id:randomUUID(),label:'Azure CLI (existing login)',provider:null,kind:'azure-cli'};saved.push(item);await persist();guard();return dto(item);});},
 async connect(id,signal){return run(signal,async(s,guard)=>{const c=find(id);if(c.kind==='azure-cli'){if(!await options.confirmStart(dto(c)))throw fault('cancelled');guard();await azureToken(s,guard,options.testAzExecutable);status.set(id,'connected');return dto(c);}const cfg=await config(c,guard);guard();if(!await options.confirmStart(dto(c)))throw fault('cancelled');guard();await sessions.get(id)?.close();sessions.delete(id);const session=await openSession(cfg,s,guard,cfg.kind==='https'?(await owner(id)).provider:undefined,options.testNetwork).catch(e=>{status.set(id,e?.code==='auth-required'?'auth-required':'unavailable');throw e;});try{guard();sessions.set(id,session);status.set(id,'connected');return dto(c);}catch(e){await session.close();throw e;}});},
 async authorize(id,signal){return run(signal,async(s,guard)=>{const c=find(id),cfg=await config(c,guard);if(cfg.kind!=='https')throw fault('unsupported','This connection owns its own login. Use Connect after signing in through its documented setup.');const detail=options.secretBox.available()?'Browser authorization; Rift stores tokens encrypted in main.':'Browser authorization; session-only tokens because secure storage is unavailable.';if(!await options.confirmStart({...dto(c),detail}))throw fault('cancelled');guard();const o=await owner(id);await o.authorize(cfg.endpoint!,s,guard,options.testNetwork);await sessions.get(id)?.close();sessions.delete(id);const session=await openSession(cfg,s,guard,o.provider,options.testNetwork).catch(e=>{status.set(id,e?.code==='auth-required'?'auth-required':'unavailable');throw e;});try{guard();sessions.set(id,session);status.set(id,'connected');return dto(c);}catch(e){await session.close();throw e;}});},
 async fetch(id,url,signal){return run(signal,async(s,guard)=>{const c=find(id);if(c.kind==='azure-cli'){if(status.get(id)!=='connected')throw fault('unavailable','Connect explicitly before Fetch.');return azureRead(url,s,guard,options.testNetwork,options.testAzExecutable);}const cfg=await config(c,guard);const session=sessions.get(id);if(!session)throw fault('unavailable','Connect explicitly before Fetch.');const source=parseSource(url);if(source.family==='azure-devops')assertAzureOrganization(cfg,source.org!);
 let count=0;const call=async(request:ReturnType<typeof pageCall>)=>{guard();if(++count>8)throw fault('unsupported');const r=await session.client.callTool(request,{signal:s,timeout:15000});guard();return r;};
 let cloudId:string|undefined;
 if(source.family==='confluence'&&session.tools.some(t=>t.name==='getAccessibleAtlassianResources')){
 const resources=rawData(await call(schemaCall(session.tools,'getAccessibleAtlassianResources',{})));
 const list=Array.isArray(resources)?resources:resources.resources??resources.data;
 if(!Array.isArray(list))throw fault('unsupported');const matches=list.filter(r=>{try{return new URL(r.url).origin===source.origin;}catch{return false;}});
 if(matches.length!==1||typeof (matches[0].id??matches[0].cloudId)!=='string')throw fault('unsupported','Requested site is not uniquely accessible on this connection.');cloudId=matches[0].id??matches[0].cloudId;
 }
 const raw=await call(pageCall(session.tools,source,cloudId));guard();return normalize(raw,source);});},
 async forget(id,signal){return run(signal,async(_s,guard,commit)=>{const old=find(id),next=saved.filter(c=>c.id!==id);await privateWrite(store,JSON.stringify(next));saved=next;commit();await sessions.get(id)?.close();sessions.delete(id);await (owners.get(id)??await oauthOwner(id,options,old.endpoint)).forget();owners.delete(id);status.delete(id);guard();},false);},
 async dispose(){disposed=true;for(const c of controllers)c.abort();await closeAll();}
 };
 return driver;
}
