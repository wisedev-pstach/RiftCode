import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rm} from 'node:fs/promises';
import {nativeMainFixture} from './fixtures/git-main-native';
test('Git loads the checked-out branch while the review comparison is being refreshed',async()=>{
 const f=await nativeMainFixture();
 try{
  f.state.activeComparisonId='current-branch';
  f.state.contextComparisonGeneration++;
  assert.equal(f.state.contextBinding(),null);
  const result=await f.api.gitWorkspace.load({requestId:'during-comparison-refresh'});
  assert.ok(result.ok,JSON.stringify(result));
  assert.equal(result.value.branch,'main');
 }finally{await rm(f.base,{recursive:true,force:true});}
});
for(const target of ['auto','origin/main'])test(`actual main/preload checkout receipt stays fresh with ${target}; one publication, explicit UI refresh owner`,async()=>{
 const f=await nativeMainFixture(target);try{const loaded=await f.api.gitWorkspace.load({requestId:'initial'});assert.ok(loaded.ok);const s=loaded.value;
 const result=await f.api.gitWorkspace.execute({requestId:'checkout',scope:s.scope,stateToken:s.stateToken,action:{kind:'checkout',branchId:s.branches.find((b:any)=>b.name==='topic').id}});
 assert.ok(result.ok,JSON.stringify(result));assert.equal(result.value.state.branch,'topic');assert.equal(result.value.oid,f.git('rev-parse','HEAD'));
 const after=await f.api.gitWorkspace.load({requestId:'readback'});assert.ok(after.ok);assert.deepEqual(result.value.state,after.value);assert.equal(f.state.snapshot.branch,'topic');assert.equal(f.counters.queue,1);assert.equal(f.counters.invalidate.generation,1);assert.equal(f.counters.events,0,'Mutation receipt owns explicit UI refresh; do not send watcher event too');
 }finally{await rm(f.base,{recursive:true,force:true});}
});
for(const change of ['comparison','root-return','frame-return'])test(`pending publication refuses external ${change} intent changes without rebasing success`,async()=>{
 const f=await nativeMainFixture();let release!:()=>void,started!:()=>void;const pending=new Promise<void>(r=>release=r),reached=new Promise<void>(r=>started=r);
 try{const loaded=await f.api.gitWorkspace.load({requestId:'initial'});assert.ok(loaded.ok);const s=loaded.value,oldSnapshot=f.state.snapshot;
 f.state.contextGenerationManager.invalidate=async()=>{f.counters.invalidate.generation++;started();await pending;};
 const operation=f.api.gitWorkspace.execute({requestId:'checkout',scope:s.scope,stateToken:s.stateToken,action:{kind:'checkout',branchId:s.branches.find((b:any)=>b.name==='topic').id}});const settled=operation.then((result:any)=>({result}), (error:any)=>({error}));
 await reached;assert.equal(f.git('symbolic-ref','HEAD'),'refs/heads/topic');
 if(change==='comparison'){f.state.contextComparisonGeneration+=2;}else if(change==='root-return'){f.state.repositoryGeneration+=2;}else{f.state.contextRendererGeneration+=2;}
 release();const outcome=await settled;assert.ok('error' in outcome || !outcome.result.ok,'No obsolete success receipt');if('error' in outcome)assert.match(String(outcome.error),/scope changed|may have completed/);
 assert.equal(f.state.snapshot,oldSnapshot,'Must not publish an obsolete comparison snapshot');assert.equal(f.counters.events,0);assert.equal(f.git('symbolic-ref','HEAD'),'refs/heads/topic','Actual checkout is not rolled back');
 }finally{release?.();await rm(f.base,{recursive:true,force:true});}
});
