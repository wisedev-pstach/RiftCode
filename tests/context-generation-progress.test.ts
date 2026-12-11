import {test} from 'node:test';import assert from 'node:assert/strict';
import {createGenerationService} from '../src/main/context-generation/service';
test('native progress counts validated calls only, scopes polls, and completes only after persistence',async()=>{
 const scope={repositoryToken:'r',comparisonToken:'c'};let release!:(s:string)=>void,save!:()=>void,runs=0,reads=0;
 const bundle={scope,label:'fixture',fingerprint:'x',files:[],sources:[],background:''};
 const service=createGenerationService({currentScope:()=>scope,describe:async()=>{reads++;return {...bundle,backgroundBytes:0}},capture:async()=>bundle,run:async()=>{runs++;return new Promise(r=>release=r)},persist:async()=>new Promise<void>(r=>save=r),load:async()=>null});
 const plan=await service.prepare({scope,provider:'claude',sourceIds:[],includeBackground:false});const job=service.generate({scope,planId:plan.id,requestId:'job',consent:true});await new Promise(r=>setImmediate(r));
 const poll=()=>service.progress!({scope,requestId:'job'});const p=await poll();assert.equal(p.phase,'analysing');assert.equal(p.completedCalls,0);assert.equal(p.totalCalls,1);const before=reads;await poll();assert.equal(reads,before);assert.equal(runs,1);
 await assert.rejects(service.progress!({scope:{...scope,repositoryToken:'wrong'},requestId:'job'}),/stale/);await assert.rejects(service.progress!({scope,requestId:'unknown'}),/unavailable/);
 release(JSON.stringify({purpose:{text:'Unknown',evidence:[],uncertainty:'No evidence'},priorities:[],files:[]}));const preview=await job;assert.equal((await poll()).phase,'checking');assert.equal((await poll()).completedCalls,1);
 const accepting=service.accept({scope,previewId:preview.id});await new Promise(r=>setImmediate(r));assert.equal((await poll()).phase,'saving');save();await accepting;assert.equal((await poll()).phase,'ready');
 await service.cancel({requestId:'job'});await assert.rejects(poll(),/unavailable/);service.dispose();
});
test('cancel removes progress and rejects deferred output without a preview',async()=>{
 const scope={repositoryToken:'r',comparisonToken:'c'};let release!:(s:string)=>void;const bundle={scope,label:'x',fingerprint:'x',files:[],sources:[],background:''};const s=createGenerationService({currentScope:()=>scope,describe:async()=>({...bundle,backgroundBytes:0}),capture:async()=>bundle,run:async()=>new Promise(r=>release=r),persist:async()=>{throw Error('must not save')},load:async()=>null});const p=await s.prepare({scope,provider:'claude',sourceIds:[],includeBackground:false});const job=s.generate({scope,planId:p.id,requestId:'cancel',consent:true});await new Promise(r=>setImmediate(r));/* cancel settles only once the aborted run has returned, so release the fake run before awaiting it */const cancelling=s.cancel({requestId:'cancel'});await assert.rejects(s.progress!({scope,requestId:'cancel'}),/unavailable/);release('{}');await assert.rejects(job,/cancelled/);await cancelling;s.dispose();
});
