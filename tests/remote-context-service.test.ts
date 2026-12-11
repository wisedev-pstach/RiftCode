import {scratch} from './scratch';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {join} from 'node:path';
import {createRemoteContextService,remoteDriverIsCurrent} from '../src/main/remote-context/service';
import type {RemoteDriver} from '../src/main/remote-context/driver-api';
import type {RepositorySnapshot} from '../src/shared/contracts';
export async function fixture(){
 const dir=await fs.mkdtemp(scratch('remote-broker-'));const root=join(dir,'repo');await fs.mkdir(root);await fs.mkdir(join(dir,'data'));
 let epoch='1'; const snapshot={root,comparisonId:'auto',targetBranch:null,startRevision:'a',endRevision:null,includeUntracked:true,updatedAt:1} as RepositorySnapshot;
 const calls:string[]=[];let fail=false;let pending:((v:any)=>void)|null=null;
 const connection={id:'connection-1',label:'Fixture',originProvider:null,transport:'https',status:'connected',endpointOrigin:'https://example.test',detail:''} as const;
 const doc={family:'confluence',url:'https://example.test/wiki/pages/1',title:'Actual fixture',body:'Returned document body',version:'7',partial:false} as const;
 const driver:RemoteDriver={describe:async()=>{calls.push('describe');return [connection]},importConnections:async()=>[connection],addHttpConnection:async()=>connection,addAzureCliConnection:async()=>connection,connect:async()=>connection,authorize:async()=>connection,fetch:async()=>{calls.push('fetch');if(fail)throw Error('SECRET token');if(pending)return new Promise(resolve=>{pending=resolve});return doc},forget:async()=>{calls.push('forget')},dispose:async()=>{calls.push('dispose')}};
 const options={userData:join(dir,'data'),getRepository:()=>({snapshot,epoch}),driver};
 const service=await createRemoteContextService(options);
 return {dir,service,options,calls,doc,snapshot,setEpoch:(v:string)=>epoch=v,setFail:()=>fail=true,cleanup:async()=>{await service.dispose();await fs.rm(dir,{recursive:true,force:true})}};
}
test('fetch persists actual body, failure preserves last good snapshot, inclusion and removal persist',async()=>{const f=await fixture();try{
 const loaded=await f.service.load({requestId:'load'});assert.ok(loaded.ok);if(!loaded.ok)return;const scope=loaded.scope;
 const fetched=await f.service.fetch({scope,requestId:'fetch',connectionId:'connection-1',url:f.doc.url,sourceId:null});assert.ok(fetched.ok);if(!fetched.ok)return;
 assert.equal(fetched.value.body,f.doc.body);assert.equal(fetched.value.version,'7');assert.equal(fetched.value.included,false);
 const included=await f.service.setIncluded({scope,requestId:'include',sourceId:fetched.value.id,included:true});assert.ok(included.ok);
 f.setFail();const failed=await f.service.fetch({scope,requestId:'refresh',connectionId:'connection-1',url:f.doc.url,sourceId:fetched.value.id});assert.equal(failed.ok,false);assert.ok(!JSON.stringify(failed).includes('SECRET'));
 f.snapshot.updatedAt++;f.setEpoch('2');const reloaded=await f.service.load({requestId:'reload'});assert.ok(reloaded.ok);if(!reloaded.ok)return;
 assert.equal(reloaded.value.sources[0].body,f.doc.body);assert.equal(reloaded.value.sources[0].fetchedAt,fetched.value.fetchedAt);assert.equal(reloaded.value.sources[0].included,true);assert.ok(reloaded.value.sources[0].lastError);
 const reopened=await createRemoteContextService(f.options);try{const r=await reopened.load({requestId:'reopen'});assert.ok(r.ok);if(r.ok){assert.equal(r.value.sources[0].body,f.doc.body);await reopened.removeSource({requestId:'remove',scope:r.scope,sourceId:fetched.value.id});const empty=await reopened.load({requestId:'empty'});assert.ok(empty.ok&&empty.value.sources.length===0)}}finally{await reopened.dispose()}
 }finally{await f.cleanup()}});
test('malformed cached snapshots fail closed',async()=>{const f=await fixture();try{const loaded=await f.service.load({requestId:'l'});assert.ok(loaded.ok);if(!loaded.ok)return;await f.service.fetch({requestId:'f',scope:loaded.scope,connectionId:'connection-1',url:f.doc.url,sourceId:null});const directory=join(f.options.userData,'remote-context-snapshots');const [file]=await fs.readdir(directory);await fs.writeFile(join(directory,file),'[{"body":"forged"}]');const reopened=await createRemoteContextService(f.options);try{const r=await reopened.load({requestId:'bad'});assert.equal(r.ok,false)}finally{await reopened.dispose()}}finally{await f.cleanup()}});
test('cancel settles a pending actual driver fetch and late body cannot publish',async()=>{const f=await fixture();try{
 const loaded=await f.service.load({requestId:'l'});assert.ok(loaded.ok);if(!loaded.ok)return;
 let release!:(v:any)=>void;let started!:()=>void;const entered=new Promise<void>(r=>started=r);
 f.options.driver.fetch=async()=>{started();return new Promise(r=>release=r)};
 const pending=f.service.fetch({requestId:'pending',scope:loaded.scope,connectionId:'connection-1',url:f.doc.url,sourceId:null});await entered;
 await f.service.cancel({requestId:'pending'});
 const result=await Promise.race([pending,new Promise<null>(r=>setTimeout(()=>r(null),100))]);
 release(f.doc);assert.ok(result,'cancellation must settle without an uncooperative driver response');assert.equal(result.ok,false);if(!result.ok)assert.equal(result.code,'cancelled');
 const after=await f.service.load({requestId:'after'});assert.ok(after.ok&&after.value.sources.length===0);
 }finally{await f.cleanup()}});
test('invalid refresh body preserves last-good content and records failed attempt',async()=>{const f=await fixture();try{
 const loaded=await f.service.load({requestId:'l'});assert.ok(loaded.ok);if(!loaded.ok)return;
 const input={scope:loaded.scope,connectionId:'connection-1',url:f.doc.url,sourceId:null};const first=await f.service.fetch({...input,requestId:'first'});assert.ok(first.ok);if(!first.ok)return;
 f.options.driver.fetch=async()=>({...f.doc,body:''});const failed=await f.service.fetch({...input,sourceId:first.value.id,requestId:'refresh'});assert.equal(failed.ok,false);
 const after=await f.service.load({requestId:'after'});assert.ok(after.ok);if(after.ok){assert.equal(after.value.sources[0].body,first.value.body);assert.equal(after.value.sources[0].fetchedAt,first.value.fetchedAt);assert.ok(after.value.sources[0].lastError)}
 }finally{await f.cleanup()}});
test('removal fences an already running refresh and prevents source resurrection',async()=>{const f=await fixture();try{
 const l=await f.service.load({requestId:'l'});assert.ok(l.ok);if(!l.ok)return;const input={scope:l.scope,connectionId:'connection-1',url:f.doc.url,sourceId:null};const first=await f.service.fetch({...input,requestId:'first'});assert.ok(first.ok);if(!first.ok)return;
 let release!:(v:any)=>void;let started!:()=>void;const entered=new Promise<void>(r=>started=r);f.options.driver.fetch=async()=>{started();return new Promise(r=>release=r)};
 const refresh=f.service.fetch({...input,sourceId:first.value.id,requestId:'refresh'});await entered;const removed=await f.service.removeSource({scope:l.scope,sourceId:first.value.id,requestId:'remove'});assert.ok(removed.ok);release(f.doc);assert.equal((await refresh).ok,false);
 const after=await f.service.load({requestId:'after'});assert.ok(after.ok&&after.value.sources.length===0);
 }finally{await f.cleanup()}});
test('concurrent removals merge against current cache instead of restoring removed sources',async()=>{const f=await fixture();try{
 const l=await f.service.load({requestId:'l'});assert.ok(l.ok);if(!l.ok)return;const input={scope:l.scope,connectionId:'connection-1',sourceId:null};const a=await f.service.fetch({...input,url:f.doc.url,requestId:'a'});f.options.driver.fetch=async(_id,url)=>({...f.doc,url});const b=await f.service.fetch({...input,url:f.doc.url+'2',requestId:'b'});assert.ok(a.ok&&b.ok);if(!a.ok||!b.ok)return;
 const results=await Promise.all([a,b].map((r,i)=>f.service.removeSource({scope:l.scope,sourceId:r.value.id,requestId:'remove'+i})));assert.ok(results.every(r=>r.ok));const after=await f.service.load({requestId:'after'});assert.ok(after.ok&&after.value.sources.length===0);
 }finally{await f.cleanup()}});
test('explicit inclusion changed during refresh is retained at publication',async()=>{const f=await fixture();try{
 const l=await f.service.load({requestId:'l'});assert.ok(l.ok);if(!l.ok)return;const input={scope:l.scope,connectionId:'connection-1',url:f.doc.url,sourceId:null};const first=await f.service.fetch({...input,requestId:'first'});assert.ok(first.ok);if(!first.ok)return;
 let release!:(v:any)=>void;let started!:()=>void;const entered=new Promise<void>(r=>started=r);f.options.driver.fetch=async()=>{started();return new Promise(r=>release=r)};const refresh=f.service.fetch({...input,sourceId:first.value.id,requestId:'refresh'});await entered;
 const included=await f.service.setIncluded({scope:l.scope,sourceId:first.value.id,requestId:'include',included:true});assert.ok(included.ok);release({...f.doc,version:'8'});const refreshed=await refresh;assert.ok(refreshed.ok);if(refreshed.ok){assert.equal(refreshed.value.included,true);assert.equal(refreshed.value.version,'8')}
 }finally{await f.cleanup()}});
test('driver callback lifetime is request-scoped across async comparison A-B-A and late errors stay stale',async()=>{const f=await fixture();try{
 const l=await f.service.load({requestId:'l'});assert.ok(l.ok);if(!l.ok)return;let release!:()=>void;let started!:()=>void;const entered=new Promise<void>(r=>started=r);let effect=true;
 f.options.driver.fetch=async()=>{started();await new Promise<void>(r=>release=r);effect=remoteDriverIsCurrent(()=>true);throw Error('old secret error')};
 const pending=f.service.fetch({scope:l.scope,requestId:'pending',connectionId:'connection-1',url:f.doc.url,sourceId:null});await entered;f.setEpoch('2');f.snapshot.comparisonId='other';f.snapshot.comparisonId='auto';f.setEpoch('3');release();const result=await pending;assert.equal(effect,false);assert.ok(!result.ok&&result.code==='stale');
 const loaded=await f.service.load({requestId:'after'});assert.ok(loaded.ok&&loaded.value.sources.length===0);
 }finally{await f.cleanup()}});
test('deadline is exactly sixty seconds and late successful body remains uncached',async t=>{const f=await fixture();let release!:(v:any)=>void;try{
 const l=await f.service.load({requestId:'l'});assert.ok(l.ok);if(!l.ok)return;let started!:()=>void;const entered=new Promise<void>(r=>started=r);f.options.driver.fetch=async()=>{started();return new Promise(r=>release=r)};
 t.mock.timers.enable({apis:['setTimeout']});const pending=f.service.fetch({scope:l.scope,requestId:'pending',connectionId:'connection-1',url:f.doc.url,sourceId:null});await entered;let settled=false;void pending.then(()=>settled=true);t.mock.timers.tick(59999);await Promise.resolve();assert.equal(settled,false);t.mock.timers.tick(1);const result=await pending;assert.ok(!result.ok&&result.code==='timeout');release(f.doc);t.mock.timers.reset();await new Promise(r=>setImmediate(r));const after=await f.service.load({requestId:'after'});assert.ok(after.ok&&after.value.sources.length===0);
 }finally{t.mock.timers.reset();release?.(f.doc);await f.cleanup()}});
test('source handles never retarget and unknown IDs never fall back to new fetch',async()=>{const f=await fixture();try{
 const l=await f.service.load({requestId:'l'});assert.ok(l.ok);if(!l.ok)return;const input={scope:l.scope,connectionId:'connection-1',url:f.doc.url,sourceId:null};const first=await f.service.fetch({...input,requestId:'first'});assert.ok(first.ok);if(!first.ok)return;const before=f.calls.filter(c=>c==='fetch').length;
 for(const [i,change]of [{url:f.doc.url+'2',sourceId:first.value.id},{sourceId:'unknown'},{connectionId:'unknown',sourceId:first.value.id}].entries()){const result=await f.service.fetch({...input,...change,requestId:'bad'+i});assert.ok(!result.ok&&result.code==='invalid')};assert.equal(f.calls.filter(c=>c==='fetch').length,before);
 }finally{await f.cleanup()}});
test('source and byte quotas admit eight 256KiB documents and reject overflow without losing cache',async()=>{const f=await fixture();try{
 const l=await f.service.load({requestId:'l'});assert.ok(l.ok);if(!l.ok)return;const body='x'.repeat(256*1024);f.options.driver.fetch=async(_id,url)=>({...f.doc,url,body});
 for(let i=0;i<8;i++){const r=await f.service.fetch({scope:l.scope,requestId:'fetch'+i,connectionId:'connection-1',url:f.doc.url+'/'+i,sourceId:null});assert.ok(r.ok)}
 const overflow=await f.service.fetch({scope:l.scope,requestId:'overflow',connectionId:'connection-1',url:f.doc.url+'/9',sourceId:null});assert.equal(overflow.ok,false);const after=await f.service.load({requestId:'after'});assert.ok(after.ok);if(after.ok){assert.equal(after.value.sources.length,8);assert.equal(after.value.sources.reduce((n,s)=>n+Buffer.byteLength(s.body),0),2*1024*1024);assert.ok(after.value.sources.every(s=>!s.included))}
 }finally{await f.cleanup()}});
test('request admission rejects ninth concurrent and repeated IDs before actual driver execution',async()=>{const f=await fixture();let release!:()=>void;try{
 await f.service.load({requestId:'init'});const gate=new Promise<void>(r=>release=r);let entered=0;f.options.driver.describe=async()=>{entered++;await gate;return []};const requests=Array.from({length:8},(_,i)=>f.service.load({requestId:'pending'+i}));
 for(let tick=0;tick<100&&entered<8;tick++)await new Promise(r=>setImmediate(r));assert.equal(entered,8);const ninth=await f.service.load({requestId:'ninth'});const repeated=await f.service.load({requestId:'pending0'});assert.ok(!ninth.ok&&ninth.code==='invalid');assert.ok(!repeated.ok&&repeated.code==='invalid');assert.equal(entered,8);release();assert.ok((await Promise.all(requests)).every(r=>r.ok));
 }finally{release?.();await f.cleanup()}});
test('late connection failure after comparison invalidation reports stale rather than an obsolete error',async()=>{const f=await fixture();try{
 const l=await f.service.load({requestId:'l'});assert.ok(l.ok);if(!l.ok)return;let reject!:(e:Error)=>void,started!:()=>void;const entered=new Promise<void>(r=>started=r);f.options.driver.connect=async()=>{started();return new Promise((_r,j)=>reject=j)};const pending=f.service.connect({scope:l.scope,connectionId:'connection-1',requestId:'connect'});await entered;f.setEpoch('2');reject(Error('obsolete secret'));const result=await pending;assert.ok(!result.ok&&result.code==='stale');assert.ok(!JSON.stringify(result).includes('secret'));
 }finally{await f.cleanup()}});
test('service independently rejects a repository retarget even without a manager guard',async()=>{const f=await fixture();try{const l=await f.service.load({requestId:'l'});assert.ok(l.ok);f.snapshot.root=join(f.dir,'another-repository');f.setEpoch('2');const after=await f.service.load({requestId:'after'});assert.ok(!after.ok&&after.code==='stale')}finally{await f.cleanup()}});
test('timed-out refresh records attempt failure without changing last successful body or age',async t=>{const f=await fixture();let release!:(v:any)=>void;try{
 const l=await f.service.load({requestId:'l'});assert.ok(l.ok);if(!l.ok)return;const input={scope:l.scope,connectionId:'connection-1',url:f.doc.url,sourceId:null};const first=await f.service.fetch({...input,requestId:'first'});assert.ok(first.ok);if(!first.ok)return;let started!:()=>void;const entered=new Promise<void>(r=>started=r);f.options.driver.fetch=async()=>{started();return new Promise(r=>release=r)};
 t.mock.timers.enable({apis:['setTimeout']});const pending=f.service.fetch({...input,sourceId:first.value.id,requestId:'refresh'});await entered;t.mock.timers.tick(60000);assert.equal((await pending).ok,false);release(f.doc);t.mock.timers.reset();const after=await f.service.load({requestId:'after'});assert.ok(after.ok);if(after.ok){const source=after.value.sources[0];assert.equal(source.body,first.value.body);assert.equal(source.version,first.value.version);assert.equal(source.fetchedAt,first.value.fetchedAt);assert.ok(source.lastError);assert.ok(source.lastAttemptAt>=source.fetchedAt)}
 }finally{t.mock.timers.reset();release?.(f.doc);await f.cleanup()}});
test('load is local-only and returns empty cache with opaque scope',async()=>{const f=await fixture();try{const r=await f.service.load({requestId:'load'});assert.equal(r.ok,true);if(!r.ok)return;assert.deepEqual(r.value.sources,[]);assert.deepEqual(f.calls,['describe','describe']);assert.ok(r.scope.repositoryToken);assert.ok(r.scope.comparisonToken);}finally{await f.cleanup()}});
