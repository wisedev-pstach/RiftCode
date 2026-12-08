import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ContextManager} from '../src/main/context-manager';
import type {RepositorySnapshot} from '../src/shared/contracts';
const snapshot={root:'/fixture'} as RepositorySnapshot;
const deferred=<T>()=>{let resolve!:(v:T)=>void;const promise=new Promise<T>(r=>resolve=r);return {promise,resolve};};
test('same lifetime acquisition is lazy and deduplicated',async()=>{
 let calls=0;const service={dispose:async()=>{}};
 const manager=new ContextManager({getBinding:()=>({key:'one',epoch:'comparison',snapshot}),create:async()=>{calls++;return service as any;},chooseReference:async()=>null,userData:'/fixture-data'});
 assert.equal(calls,0);const a=manager.current(),b=manager.current();assert.equal(await a,await b);assert.equal(calls,1);
});
test('late factory is disposed before replacement acquisition and old IO shutdown is awaited',async()=>{
 let key='a',calls=0,disposed=0;const created=deferred<any>(),closing=deferred<void>();let options:any;
 const manager=new ContextManager({getBinding:()=>({key,epoch:key,snapshot}),create:async value=>{options=value;if(++calls===1)return created.promise;return {dispose:async()=>{}} as any;},chooseReference:async()=>null,userData:'/fixture-data'});
 const old=manager.current();const rejected=assert.rejects(old,/changed/);await new Promise(r=>setImmediate(r));
 key='b';const invalidated=manager.invalidate();const next=manager.current();created.resolve({dispose:async()=>{disposed++;await closing.promise;}});
 await new Promise(r=>setImmediate(r));assert.equal(options.isCurrent(),false);assert.throws(()=>options.getRepository(),/changed/);assert.equal(calls,1);assert.equal(disposed,1);
 closing.resolve();await rejected;await invalidated;await next;assert.equal(calls,2);
});
test('disposal errors fail closed but a later acquisition retries cleanup',async()=>{
 let key='a',calls=0,fail=true,closes=0;
 const manager=new ContextManager({getBinding:()=>({key,epoch:key,snapshot}),create:async()=>{calls++;return {dispose:async()=>{closes++;if(fail)throw Error('cleanup failed');}} as any;},chooseReference:async()=>null,userData:'/fixture-data'});
 await manager.current();key='b';await assert.rejects(manager.invalidate(),/cleanup failed/);await assert.rejects(manager.current(),/cleanup failed/);assert.equal(calls,1);
 fail=false;await manager.current();assert.equal(calls,2);assert.equal(closes,3);
});
test('picker never rebinds to changed comparison, refresh or replacement root',async()=>{
 for(const change of ['comparison','refresh','root']){
  let key='a',epoch='original';const picked=deferred<string|null>();let options:any;
  const manager=new ContextManager({getBinding:()=>({key,epoch,snapshot}),create:async value=>{options=value;return {dispose:async()=>{}} as any;},chooseReference:async()=>picked.promise,userData:'/fixture-data'});
  await manager.current();const pending=options.chooseReference('file');if(change==='root')key='b';else epoch=change;
  picked.resolve('/literal/[chosen].md');await assert.rejects(pending,/changed/);
 }
});
test('unchanged picker preserves exact literal path and service reads latest trusted snapshot',async()=>{
 let epoch='old',current=snapshot,options:any;
 const manager=new ContextManager({getBinding:()=>({key:'a',epoch,snapshot:current}),create:async value=>{options=value;return {dispose:async()=>{}} as any;},chooseReference:async()=>'/literal/ [a] .md',userData:'/fixture-data'});
 const service=await manager.current();epoch='new';current={...snapshot,updatedAt:2};assert.equal(await manager.current(),service);assert.equal(options.getRepository().snapshot,current);assert.equal(await options.chooseReference('file'),'/literal/ [a] .md');
});
