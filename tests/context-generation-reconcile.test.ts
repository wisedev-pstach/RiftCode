import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {scratch} from './scratch';
import {GenerationStore} from '../src/main/context-generation/store';
import {createGenerationService} from '../src/main/context-generation/service';

test('a pull repairs a legacy 70/83 queue and later same-size edits invalidate only changed files',async t=>{
 const base=await mkdtemp(scratch('reconcile-'));
 t.after(()=>rm(base,{recursive:true,force:true}));
 const root=join(base,'repo'),data=join(base,'data');
 await mkdir(root);await mkdir(data);
 const guard=()=>{};
 const store=await GenerationStore.open(data,root,'branch',guard);
 const scope={repositoryToken:'repo',comparisonToken:'branch'};
 const create=(path:string)=>({path,body:'export const x=1;',startLine:1});
 const original=Array.from({length:83},(_,i)=>create('file'+i+'.ts'));
 const claim={text:'Saved',evidence:[],uncertainty:'Example'};
 const markdown='# Old briefing';
 await store.write({
  id:'old',scope,provider:'codex',label:'Branch',createdAt:1,fingerprint:'a'.repeat(64),
  selection:{scope,provider:'codex',purpose:'briefing',sourceIds:[],includeBackground:false},
  coverage:{files:original.map(f=>({path:f.path,lines:1,bytes:f.body.length})),sources:[],backgroundBytes:0,skippedFiles:[]},
  included:true,markdown,markdownLocation:store.markdownPath(markdown),
  content:{purpose:claim,priorities:[],files:original.slice(0,70).map(({path})=>({
   path,role:'Model',what:claim,purpose:claim,placement:claim,watchFor:claim
  }))}
 },guard);
 const calls:string[]=[];
 const files=original.slice(0,70);
 async function reopen(){
  const service=createGenerationService({
   currentScope:()=>scope,backgroundFiles:true,loadedOutdated:()=>true,
   describe:async()=>{throw Error('unexpected describe');},
   capture:async selection=>({scope,label:'Branch',fingerprint:'b'.repeat(64),sources:[],background:'',
    files:files.filter(f=>!selection.targetFile||selection.targetFile===f.path)}),
   load:s=>store.read(s,guard),persist:(value,check)=>store.write(value,check??guard),
   run:async(_provider,input,_signal,_model,_activity,bundle)=>{
    calls.push(bundle!.files[0].path);
    assert.ok(!input.includes(markdown));
    const c={t:'Current explanation',l:[1]};
    return JSON.stringify({role:'Model',what:c,why:c,flow:[c]});
   }
  });
  try{
   for(let i=0;i<200;i++){
    const state=await service.load({scope});
    if(!state.background?.running)return state;
    await delay(10);
   }
   assert.fail('queue did not settle');
  }finally{service.dispose();}
 }
 const repaired=await reopen();
 assert.deepEqual(repaired.background,{done:70,total:70,running:false});
 assert.deepEqual(calls,[]);
 assert.equal(repaired.accepted?.included,false);
 assert.equal(repaired.accepted?.briefingStale,true);
 assert.equal(repaired.accepted?.markdown,markdown);
 files.shift();
 files[0].body='export const x=2;';
 files.push(create('new.ts'));
 const changed=await reopen();
 assert.deepEqual(changed.background,{done:70,total:70,running:false});
 assert.deepEqual(calls,['file1.ts','new.ts']);
 assert.ok(!changed.accepted?.content.files.some(f=>f.path==='file0.ts'));
 await reopen();
 assert.equal(calls.length,2);
});
