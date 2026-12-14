import {scratch} from './scratch';
import {test} from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rm} from 'node:fs/promises';import {join} from 'node:path';
import {GenerationStore} from '../src/main/context-generation/store';import {createGenerationService} from '../src/main/context-generation/service';
const scope={repositoryToken:'r',comparisonToken:'c'};
async function fixture(){
 const base=await mkdtemp(scratch('stale-briefing-')),root=join(base,'repo'),data=join(base,'data');await mkdir(root);await mkdir(data);const store=await GenerationStore.open(data,root,['unchanged-key'],()=>{});
 let fingerprint='a'.repeat(64),sources=[{id:'provided',label:'Provided',body:'PRIVATE_SOURCE_BODY'}],general='# PRIVATE_OLD_BRANCH_BRIEFING';const inputs:string[]=[];
 const code={path:'a.ts',body:'export const a=1;',startLine:1};const codes=[code,{...code,path:'b.ts'}];
 const service=createGenerationService({
  currentScope:()=>scope,
  describe:async()=>({scope,fingerprint,label:'Branch',files:codes.map(c=>({path:c.path,bytes:c.body.length,lines:1})),sources:sources.map(s=>({id:s.id,label:s.label,bytes:s.body.length})),backgroundBytes:0}),
  capture:async()=>({scope,fingerprint,label:'Branch',files:codes,sources,background:''}),
  load:s=>store.read(s,()=>{}),persist:(v,guard)=>store.write(v,guard??(()=>{})),markdownLocation:md=>store.markdownPath(md),
  run:async(_p,input)=>{inputs.push(input);if(!input.includes('compact JSON object'))return general;const path=input.includes('FILE "b.ts"')?'b.ts':'a.ts';const c={text:'Current file explanation',evidence:[{path,line:1}],uncertainty:null};return JSON.stringify({purpose:c,priorities:[],files:[{path,role:'Model',what:c,purpose:c,placement:c,watchFor:c,flows:[c]}]});}
 });
 let id=0;const run=async(purpose:'briefing'|'file',targetFile='a.ts')=>{const plan=await service.prepare({scope,provider:'claude',purpose,...(purpose==='file'?{targetFile}:{}),allSources:true,sourceIds:[],includeBackground:false});const preview=await service.generate({scope,planId:plan.id,requestId:'r'+id++,consent:true});return service.accept({scope,previewId:preview.id});};
 return {service,store,inputs,run,change(){fingerprint='b'.repeat(64);code.body='export const a=2;';},forget(){fingerprint='c'.repeat(64);sources=[];},freshGeneral(){general='# FRESH_BRANCH_BRIEFING';},async close(){service.dispose();await rm(base,{recursive:true,force:true});}};
}
test('changed-code file acceptance preserves real Markdown as stale without disabling current file; general refresh clears stale',async()=>{
 const f=await fixture();try{
  const old=await f.run('briefing');f.change();const file=await f.run('file');assert.equal(file.markdown,old.markdown);assert.equal(file.briefingStale,true);assert.equal(file.content.files[0].what.text,'Current file explanation');assert.equal(file.included,false);assert.ok(!f.inputs[1].includes(old.markdown!));
  const saved=await f.store.read(scope,()=>{});assert.equal(saved?.briefingStale,true);assert.equal(await readFile(saved!.markdownLocation!,'utf8'),old.markdown);await assert.rejects(f.service.setIncluded({scope,included:true}),/stale/i);
  f.freshGeneral();const refreshed=await f.run('briefing');assert.equal(refreshed.briefingStale,undefined);assert.equal(refreshed.markdown,'# FRESH_BRANCH_BRIEFING');assert.equal((await f.service.setIncluded({scope,included:true})).included,true);
 }finally{await f.close();}
});
test('forgotten-source Markdown stays display-only across later matching file fingerprints and inclusion remains blocked',async()=>{
 const f=await fixture();try{
  const old=await f.run('briefing');f.forget();const file=await f.run('file');assert.equal(file.markdown,old.markdown);assert.equal(file.briefingStale,true);assert.ok(!f.inputs[1].includes(old.markdown!));assert.ok(!f.inputs[1].includes('PRIVATE_SOURCE_BODY'));
  const second=await f.run('file','b.ts');assert.equal(second.briefingStale,true);assert.ok(!f.inputs[2].includes(old.markdown!),'even a matching fingerprint must not send retained stale Markdown');assert.ok(!f.inputs[2].includes('PRIVATE_SOURCE_BODY'));
  const cached=await f.run('file');assert.equal(cached.briefingStale,true);assert.equal(cached.included,false);assert.equal(f.inputs.length,3,'matching current file remains reusable without provider call');await assert.rejects(f.service.setIncluded({scope,included:true}),/stale/i);assert.equal((await f.store.read(scope,()=>{}))?.briefingStale,true);
  f.freshGeneral();const refreshed=await f.run('briefing');
  assert.doesNotMatch(f.inputs[3],/PRIVATE_OLD_BRANCH_BRIEFING|PRIVATE_SOURCE_BODY|PREVIOUS BRIEFING|RECENT AGENT CONVERSATION/);
  assert.equal(refreshed.markdown,'# FRESH_BRANCH_BRIEFING');
  assert.deepEqual(refreshed.coverage?.sources,[]);
  assert.deepEqual(refreshed.content.files,[]);
 }finally{await f.close();}
});
