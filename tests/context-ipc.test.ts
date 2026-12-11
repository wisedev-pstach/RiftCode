import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {ContextApi} from '../src/shared/context-workspace';
import {registerContextWorkspaceIpc} from '../src/main/context-ipc';

test('Context IPC is a closed eight-method surface and rejects sender/input before native access',async()=>{
 const handlers=new Map<string,(event:unknown,...args:unknown[])=>Promise<unknown>>();let gets=0;
 registerContextWorkspaceIpc({handle:(name,fn)=>handlers.set(name,fn)},async()=>{gets++;return {} as ContextApi;},event=>{if(event!=='trusted')throw Error('Untrusted sender');});
 assert.deepEqual([...handlers.keys()].sort(),['briefing','cancel','choose-reference','discover','document','file','forget-reference','refresh'].map(x=>'context-workspace:'+x).sort());
 const discover=handlers.get('context-workspace:discover')!;
 await assert.rejects(()=>discover('foreign',{requestId:'one'}),/Untrusted/);
 await assert.rejects(()=>discover('trusted',{requestId:'one',root:'/outside'}),/Invalid/);
 await assert.rejects(()=>discover('trusted',{requestId:'one'},'extra'),/Invalid/);
 await assert.rejects(()=>handlers.get('context-workspace:file')!('trusted',{requestId:'one',scope:{repositoryToken:'repo',comparisonToken:'comparison'},featureId:null,path:'../escape'}),/Invalid/);
 await assert.rejects(()=>handlers.get('context-workspace:choose-reference')!('trusted',{requestId:'one',scope:{repositoryToken:'repo',comparisonToken:'comparison'},kind:'url'}),/Invalid/);
 assert.equal(gets,0);
});

test('Context IPC rejects a result after native scope or sender changes',async()=>{
 for(const invalidate of ['epoch','sender']){
  let epoch=1,trusted=true,finish:((value:unknown)=>void)|undefined,started:(()=>void)|undefined;
  const entered=new Promise<void>(r=>{started=r;});const handlers=new Map<string,any>();
  const api={discover:async()=>{started!();return new Promise(resolve=>{finish=resolve;});}} as ContextApi;
  registerContextWorkspaceIpc({handle:(name,fn)=>handlers.set(name,fn)},async()=>api,()=>{if(!trusted)throw Error('Untrusted sender');},()=>epoch);
  const pending=handlers.get('context-workspace:discover')('trusted',{requestId:'one'});await entered;
  if(invalidate==='epoch')epoch++;else trusted=false;finish!({ok:true});
  if(invalidate==='epoch')assert.deepEqual(await pending,{ok:false,requestId:'one',code:'stale',message:'Context workspace changed during the request.'});
  else await assert.rejects(()=>pending,/Untrusted/);
 }
});

test('Context IPC passes only the validated DTO and rejects acquisition across epochs',async()=>{
 let epoch=1,called=0;const handlers=new Map<string,any>();const input={scope:{repositoryToken:'repo',comparisonToken:'comparison'},requestId:'one',featureId:null,path:'src/a.ts'};
 const api={file:async(value:unknown)=>{assert.deepEqual(value,input);called++;return 'result';}} as unknown as ContextApi;
 registerContextWorkspaceIpc({handle:(name,fn)=>handlers.set(name,fn)},async()=>api,()=>{},()=>epoch);
 assert.equal(await handlers.get('context-workspace:file')('trusted',input),'result');assert.equal(called,1);
 const stale=new Map<string,any>();registerContextWorkspaceIpc({handle:(name,fn)=>stale.set(name,fn)},async()=>{epoch++;return api;},()=>{},()=>epoch);
 assert.equal((await stale.get('context-workspace:file')('trusted',input)).code,'stale');assert.equal(called,1);
});
