import {test} from 'node:test';
import assert from 'node:assert/strict';
import {withFileLockRetry} from '../src/main/context/io';
import {createGenerationService} from '../src/main/context-generation/service';
import type {GeneratedContext} from '../src/shared/context-generation';

test('Windows sharing violations retry briefly and stop when the workspace changes',async()=>{
 let count=0;
 const locked=Object.assign(new Error('locked'),{code:'EPERM'});
 const read=async()=>{if(++count<3)throw locked;return 'ok';};
 assert.equal(await withFileLockRetry(read,()=>{},'win32'),'ok');
 assert.equal(count,3);
 count=0;
 await assert.rejects(withFileLockRetry(read,()=>{if(count)throw Error('scope changed');},'win32'),/scope changed/);
 assert.equal(count,1);
 count=0;
 await assert.rejects(withFileLockRetry(read,()=>{},'linux'),/locked/);
 assert.equal(count,1);
 let invalid=0;
 await assert.rejects(withFileLockRetry(async()=>{invalid++;throw Object.assign(Error('missing'),{code:'ENOENT'});},()=>{},'win32'),/missing/);
 assert.equal(invalid,1);
});

test('manual Context retry only requests missing explanations and never retries on poll',async t=>{
 const scope={repositoryToken:'r',comparisonToken:'c'};
 const files=['saved.ts','retry.ts'].map(path=>({path,body:'let x=1;',startLine:1}));
 const claim={text:'Code',uncertainty:'Example',evidence:[]};
 let saved:GeneratedContext={scope,id:'context',createdAt:1,provider:'codex',fingerprint:'fp',label:'branch',markdown:'# Current',included:false,
  selection:{scope,provider:'codex',purpose:'briefing',sourceIds:[],includeBackground:false},
  coverage:{files:files.map(f=>({path:f.path,lines:1,bytes:f.body.length})),sources:[],backgroundBytes:0,skippedFiles:[]},
  content:{purpose:claim,priorities:[],files:[]}};
 const calls:string[]=[];let scans=0;
 const service=createGenerationService({currentScope:()=>scope,backgroundFiles:true,loadedOutdated:()=>true,
  load:async()=>structuredClone(saved),persist:async v=>{saved=v;},
  describe:async()=>{throw Error('not expected');},
  capture:async()=>{
   if(++scans===1)throw Error('checkout unavailable');
   return {scope,files,sources:[],background:'',label:'branch',fingerprint:'fp'};
  },
  run:async(_provider,_input,_signal,_model,_activity,bundle)=>{
   const path=bundle!.files[0].path;calls.push(path);
   if(path==='retry.ts'&&calls.length===2)throw Error('provider unavailable');
   const c={t:'Current explanation',l:[1]};
   return JSON.stringify({role:'Model',what:c,why:c,flow:[c]});
  }
 });
 t.after(()=>service.dispose());
 async function settle(){
  for(let i=0;i<100;i++){
   const state=await service.load({scope});if(!state.background?.running)return state.background;
   await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.fail('queue did not settle');
 }
 assert.deepEqual(await settle(),{done:0,total:2,running:false});
 await settle();
 assert.equal(scans,1);
 await service.resumeBackground!({scope,consent:true});
 assert.deepEqual(await settle(),{done:1,total:2,running:false});
 await settle();
 assert.deepEqual(calls,['saved.ts','retry.ts']);
 await service.resumeBackground!({scope,consent:true});
 assert.deepEqual(await settle(),{done:2,total:2,running:false});
 assert.deepEqual(calls,['saved.ts','retry.ts','retry.ts']);
});
