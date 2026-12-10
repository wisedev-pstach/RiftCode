import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createBundleReader} from '../src/main/context-generation/bundle';
import {createGenerationService} from '../src/main/context-generation/service';
const scope={repositoryToken:'r',comparisonToken:'c'};
test('oversized code is an explicit coverage omission, not a silent truncation or an 80-file blocker',async()=>{
 const reader=createBundleReader({current:()=>({scope,label:'Large file',paths:['src/large.ts','src/small.ts']}),readCode:async path=>path.includes('large')?'x'.repeat(33000):'export const x=1;',sources:()=>[],background:()=>''});
 const inventory=await reader.describe({scope,provider:'claude',sourceIds:[],includeBackground:false});assert.equal(inventory.files.length,1);assert.equal(inventory.skippedFiles?.[0].path,'src/large.ts');assert.match(inventory.skippedFiles?.[0].reason??'',/32000/);
});

test('synthesis cannot introduce a new code citation and a failed stage leaves accepted context intact',async()=>{
 const paths=Array.from({length:13},(_,i)=>`src/f${i}.ts`);const reader=createBundleReader({current:()=>({scope,label:'Synthetic change',paths}),readCode:async()=> 'export const value=1;',sources:()=>[],background:()=>''});let saved:any={id:'last-good'},calls=0;
 const service=createGenerationService({currentScope:()=>scope,...reader,load:async()=>saved,persist:async value=>{saved=value;},run:async(_p,input)=>{calls++;const b=JSON.parse(input.split('BOUNDED INPUT JSON:\n')[1]);const c=b.summaries?{...claim(paths[0]),evidence:[{path:paths[0],line:999}]}:claim(b.files[0].path);return JSON.stringify({purpose:c,priorities:[],files:b.files.map((f:any)=>({path:f.path,role:'Service',what:claim(f.path),purpose:claim(f.path),placement:claim(f.path),watchFor:claim(f.path)}))});}});
 const plan=await service.prepare({scope,provider:'claude',sourceIds:[],includeBackground:true,allSources:true});await assert.rejects(service.generate({scope,planId:plan.id,requestId:'bad-synthesis',consent:true}),/Synthesis invented/);assert.equal(calls,3);assert.equal(saved.id,'last-good');
});

const claim=(path:string)=>({text:'Implements bounded retention flow.',evidence:[{path,line:1}],uncertainty:null});
test('full changeset partitions 121 pinned files, shares selected evidence in every call, synthesizes only validated citations',async()=>{
 const paths=Array.from({length:121},(_,i)=>`src/file${String(i).padStart(3,'0')}.ts`);
 const reader=createBundleReader({current:()=>({scope,label:'Pinned change',paths}),readCode:async()=> 'export const retention = 1;',sources:()=>[{id:'policy',label:'Fetched policy',body:'SYNTHETIC_FETCHED_POLICY: retain for one day.'},{id:'manual-link:0',label:'Reference only · https://example.invalid/spec',body:'Reference metadata only; page not fetched: https://example.invalid/spec'}],background:()=>''});
 const calls:any[]=[];let saved:any=null;
 const service=createGenerationService({currentScope:()=>scope,...reader,run:async(_provider,input,_signal,model)=>{assert.equal(model,'synthetic-model');assert.match(input,/SYNTHETIC_FETCHED_POLICY/);assert.match(input,/page not fetched/);const b=JSON.parse(input.split('BOUNDED INPUT JSON:\n')[1]);calls.push(b);const c=b.summaries?.[0].purpose??claim(b.files[0]?.path??paths[0]);return JSON.stringify({purpose:c,priorities:[c],files:b.files.map((f:any)=>({path:f.path,role:'Service',what:claim(f.path),purpose:claim(f.path),placement:claim(f.path),watchFor:claim(f.path)}))});},persist:async value=>{saved=value;},load:async()=>saved});
 const plan=await service.prepare({scope,provider:'codex',model:'synthetic-model',sourceIds:[],includeBackground:true,allSources:true});
 assert.equal(calls.length,0);assert.equal(plan.files.length,121);assert.ok(plan.callCount!>1);
 const preview=await service.generate({scope,planId:plan.id,requestId:'full',consent:true});assert.equal(preview.content.files.length,121);assert.equal(preview.coverage?.files.length,121);assert.equal(preview.coverage?.skippedFiles?.length,0);assert.equal(calls.length,plan.callCount);assert.ok(calls.every(b=>b.files.length<=12));assert.equal(preview.selection.model,'synthetic-model');await service.accept({scope,previewId:preview.id});assert.equal(saved.included,false);
});
