import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createBundleReader} from '../src/main/context-generation/bundle';
import {createGenerationService} from '../src/main/context-generation/service';
const scope={repositoryToken:'r',comparisonToken:'c'};
const claim=(path:string)=>({text:'Implements bounded retention flow.',evidence:[{path,line:1}],uncertainty:null});
const fileResult=(path:string)=>({path,role:'Service',what:claim(path),purpose:claim(path),placement:claim(path),watchFor:claim(path),flows:[claim(path)]});

test('oversized code is an explicit coverage omission, not a silent truncation or an 80-file blocker',{timeout:10000},async()=>{
 const reader=createBundleReader({current:()=>({scope,label:'Large file',paths:['src/large.ts','src/small.ts']}),readCode:async path=>path.includes('large')?'x'.repeat(33000):'export const x=1;',sources:()=>[],background:()=>''});
 const inventory=await reader.describe({scope,provider:'claude',sourceIds:[],includeBackground:false});assert.equal(inventory.files.length,1);assert.equal(inventory.skippedFiles?.[0].path,'src/large.ts');assert.match(inventory.skippedFiles?.[0].reason??'',/32000/);
});

test('a lazy file cannot introduce an out-of-bounds citation; failed generation retains the saved briefing',{timeout:10000},async()=>{
 const paths=Array.from({length:13},(_,i)=>`src/f${i}.ts`);const reader=createBundleReader({current:()=>({scope,label:'Synthetic change',paths}),readCode:async()=> 'export const value=1;',sources:()=>[],background:()=>''});let saved:any=null,calls=0;
 const markdown='# Last-good branch briefing\n\nGenerated feature intent; file details are lazy.';
 const service=createGenerationService({currentScope:()=>scope,...reader,load:async()=>saved,persist:async value=>{saved=value;},run:async(_p,input)=>{calls++;if(!input.includes('compact JSON object'))return markdown;const b={files:paths.filter((p:string)=>input.includes('FILE '+JSON.stringify(p))).map((path:string)=>({path}))};assert.deepEqual(b.files.map((f:any)=>f.path),[paths[0]]);assert.match(input,/# Last-good branch briefing/);const c={...claim(paths[0]),evidence:[{path:paths[0],line:999}]};return '```json\n'+JSON.stringify({purpose:c,priorities:[],files:[fileResult(paths[0])]})+'\n```';}});
 const selection={scope,provider:'claude' as const,sourceIds:[],includeBackground:true,allSources:true as const};const general=await service.prepare({...selection,purpose:'briefing'});const briefing=await service.generate({scope,planId:general.id,requestId:'briefing',consent:true});await service.accept({scope,previewId:briefing.id});
 const plan=await service.prepare({...selection,purpose:'file',targetFile:paths[0]});await assert.rejects(service.generate({scope,planId:plan.id,requestId:'bad-file-citation',consent:true}),/Code citation outside supplied lines/);assert.equal(calls,2,'one briefing and one focused file call, never synthesis');assert.equal(saved.id,briefing.id);assert.equal(saved.markdown,markdown);assert.equal(saved.content.files.length,0);service.dispose();
});

test('121-file inventory uses one briefing call with all supplied evidence; files are analyzed only on explicit focused requests',{timeout:10000},async()=>{
 const paths=Array.from({length:121},(_,i)=>`src/file${String(i).padStart(3,'0')}.ts`);
 const reader=createBundleReader({current:()=>({scope,label:'Pinned change',paths}),readCode:async()=> 'export const retention = 1;',sources:()=>[{id:'policy',label:'Fetched policy',body:'SYNTHETIC_FETCHED_POLICY: retain for one day.'},{id:'manual-link:0',label:'Reference only · https://example.invalid/spec',body:'Reference metadata only; page not fetched: https://example.invalid/spec'},{id:'attachment',label:'Granted readable attachment',body:'SYNTHETIC_ATTACHMENT_BODY'}],background:()=> 'SYNTHETIC_SAVED_BACKGROUND'});
 const calls:any[]=[];let saved:any=null;const markdown='# Pinned branch briefing\n\nIntent, integration and limits. Not exhaustive file analysis.';
 const service=createGenerationService({currentScope:()=>scope,...reader,run:async(_provider,input,_signal,model)=>{assert.equal(model,'synthetic-model');for(const marker of ['SYNTHETIC_FETCHED_POLICY','page not fetched','SYNTHETIC_ATTACHMENT_BODY','SYNTHETIC_SAVED_BACKGROUND'])assert.ok(input.includes(marker));const focused=input.includes('compact JSON object');const b=focused?{files:paths.filter((p:string)=>input.includes('FILE '+JSON.stringify(p))).map((path:string)=>({path}))}:JSON.parse(input.split('NATIVE COMPARISON AND PROVIDED CONTEXT:\n')[1]);calls.push({focused,b});if(!focused){assert.ok(b.files.every((f:any)=>!('body' in f)),'general inventory is not fabricated code inspection');return markdown;}assert.deepEqual(b.files.map((f:any)=>f.path),[paths[0]]);assert.match(input,/# Pinned branch briefing/);const c=claim(paths[0]);return JSON.stringify({purpose:c,priorities:[c],files:[fileResult(paths[0])]});},persist:async value=>{saved=value;},load:async()=>saved});
 const selection={scope,provider:'codex' as const,model:'synthetic-model',sourceIds:[],includeBackground:true,allSources:true as const};const plan=await service.prepare({...selection,purpose:'briefing'});
 assert.equal(calls.length,0);assert.equal(plan.files.length,121);assert.equal(plan.callCount,1);
 const preview=await service.generate({scope,planId:plan.id,requestId:'full',consent:true});assert.equal(preview.markdown,markdown);assert.equal(preview.content.files.length,0);assert.equal(preview.coverage?.files.length,121);assert.equal(preview.coverage?.skippedFiles?.length,0);assert.equal(calls.length,1);assert.equal(calls[0].b.files.length,121);assert.equal(preview.selection.model,'synthetic-model');await service.accept({scope,previewId:preview.id});assert.equal(saved.included,false);
 const focused=await service.prepare({...selection,purpose:'file',targetFile:paths[0]});const file=await service.generate({scope,planId:focused.id,requestId:'focused',consent:true});await service.accept({scope,previewId:file.id});assert.equal(file.markdown,markdown);assert.equal(file.content.files.length,1);assert.equal(calls.length,2);
 const cachePlan=await service.prepare({...selection,purpose:'file',targetFile:paths[0]});const cached=await service.generate({scope,planId:cachePlan.id,requestId:'cached',consent:true});assert.equal(cached.content.files.length,1);assert.equal(calls.length,2,'matching focused cache adds no provider call');service.dispose();
});

test('refresh rebuilds background explanations from current sources and drops a late result from the old briefing',{timeout:10000},async()=>{
 const path='src/feature.ts';
 let source={id:'old',label:'Old resource',body:'OLD_SOURCE_BODY'};
 const reader=createBundleReader({current:()=>({scope,label:'Branch comparison',paths:[path]}),readCode:async()=> 'export const feature = true;',sources:()=>[source],background:()=>''});
 let saved:import('../src/shared/context-generation').GeneratedContext|null=null;
 let oldSignal:AbortSignal|undefined,oldStarted!:()=>void,releaseOld!:()=>void,freshSaved!:()=>void;
 const started=new Promise<void>(resolve=>{oldStarted=resolve;});
 const late=new Promise<void>(resolve=>{releaseOld=resolve;});
 const refreshedFile=new Promise<void>(resolve=>{freshSaved=resolve;});
 const published:string[]=[];
 const service=createGenerationService({
  currentScope:()=>scope,...reader,backgroundFiles:true,load:async()=>saved,
  persist:async value=>{saved=value;const text=value.content.files[0]?.what.text;if(text){published.push(text);if(text==='Fresh file')freshSaved();}},
  run:async(_provider,input,signal)=>{
   if(!input.includes('compact JSON object')){
    if(input.includes('NEW_SOURCE_BODY')){
     assert.doesNotMatch(input,/OLD_SOURCE_BODY|Old briefing/);
     return '# Fresh briefing';
    }
    return '# Old briefing';
   }
   const old=input.includes('OLD_SOURCE_BODY');
   if(old){oldSignal=signal;oldStarted();await late;}
   else{assert.match(input,/NEW_SOURCE_BODY/);assert.match(input,/# Fresh briefing/);assert.doesNotMatch(input,/# Old briefing/);}
   const c={...claim(path),text:old?'Late old file':'Fresh file'};
   return JSON.stringify({purpose:c,priorities:[],files:[{...fileResult(path),what:c}]});
  }
 });
 const refresh=async(requestId:string)=>{
  const plan=await service.prepare({scope,provider:'codex',purpose:'briefing',sourceIds:[],allSources:true,includeBackground:true});
  const preview=await service.generate({scope,planId:plan.id,requestId,consent:true});
  return service.accept({scope,previewId:preview.id});
 };
 try{
  await refresh('initial');await started;
  source={id:'new',label:'Current resource',body:'NEW_SOURCE_BODY'};
  const result=await refresh('refresh');
  assert.equal(result.markdown,'# Fresh briefing');
  assert.deepEqual(result.selection.sourceIds,['new']);
  assert.ok(oldSignal?.aborted);
  releaseOld();await refreshedFile;
  assert.deepEqual(published,['Fresh file']);
 }finally{releaseOld();service.dispose();}
});
