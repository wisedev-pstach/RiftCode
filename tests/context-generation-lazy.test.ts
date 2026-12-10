import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createGenerationService,validateSemanticContext} from '../src/main/context-generation/service';
const scope={repositoryToken:'r',comparisonToken:'c'};
const claim={text:'A value',evidence:[{path:'f0.ts',line:1}],uncertainty:null};
const file={path:'f0.ts',role:'Model',what:claim,purpose:claim,placement:claim,watchFor:claim,flows:[claim]};
test('strict single JSON fence is accepted but prose, multiple fences and invented citations still fail',()=>{
 const b={scope,fingerprint:'x',label:'test',files:[{path:'f0.ts',body:'value',startLine:1}],sources:[],background:''};
 const raw=JSON.stringify({purpose:claim,priorities:[],files:[file]});
 assert.equal(validateSemanticContext('```json\n'+raw+'\n```',b).files[0].path,'f0.ts');
 assert.throws(()=>validateSemanticContext('Here: ```json\n'+raw+'\n```',b));
 assert.throws(()=>validateSemanticContext('```json\n'+raw+'\n```\n```json\n{}\n```',b));
 assert.throws(()=>validateSemanticContext('```json\n'+raw.replaceAll('"line":1','"line":999')+'\n```',b),/citation/);
});
test('one Markdown briefing call, all evidence, focused cached files and stale inclusion fence',async()=>{
 let saved:any=null,runs=0,fingerprint='a';const inputs:string[]=[];
 const files=Array.from({length:160},(_,i)=>({path:`f${i}.ts`,body:'export const value=1;',startLine:1}));
 const sources=[{id:'notes',label:'Saved notes and link metadata',body:'ALL NOTES https://example.invalid supplied reference only'},{id:'body',label:'Fetched page',body:'ALL FETCHED BODY'},{id:'attachment',label:'Granted attachment',body:'ALL ATTACHMENT'}];
 const service=createGenerationService({currentScope:()=>scope,describe:async()=>({scope,fingerprint,label:'fixed comparison',files:files.map(f=>({path:f.path,lines:1,bytes:f.body.length})),sources:sources.map(s=>({...s,bytes:s.body.length})),backgroundBytes:14}),capture:async()=>({scope,fingerprint,label:'fixed comparison',files,sources,background:'ALL BACKGROUND'}),run:async(_p,input)=>{runs++;inputs.push(input);return input.includes('Return ONLY JSON')?'```json\n'+JSON.stringify({purpose:claim,priorities:[],files:[file]})+'\n```':'# Branch briefing\n\nGenerated intent and limits.';},persist:async(v,check)=>{check?.();saved=v;},load:async()=>saved});
 const selection={scope,provider:'claude' as const,allSources:true as const,sourceIds:[],includeBackground:true};
 const run=async(extra:any,id:string)=>{const p=await service.prepare({...selection,...extra});assert.equal(p.callCount,1);const v=await service.generate({scope,planId:p.id,requestId:id,consent:true});return service.accept({scope,previewId:v.id});};
 const general=await run({purpose:'briefing'},'general');assert.equal(runs,1);assert.equal(general.markdown,'# Branch briefing\n\nGenerated intent and limits.');assert.equal(general.content.files.length,0);
 for(const s of ['ALL NOTES','ALL FETCHED BODY','ALL ATTACHMENT','ALL BACKGROUND'])assert.ok(inputs[0].includes(s));assert.ok(!inputs[0].includes('export const value=1;'),'general input inventories code; provider reads as needed, no exhaustive inline batches');
 const focused=await run({purpose:'file',targetFile:'f0.ts'},'file');assert.equal(runs,2);assert.equal(focused.markdown,general.markdown);assert.equal(focused.content.files.length,1);assert.ok(inputs[1].includes(general.markdown));for(const s of ['ALL NOTES','ALL FETCHED BODY','ALL ATTACHMENT','ALL BACKGROUND'])assert.ok(inputs[1].includes(s));
 await run({purpose:'file',targetFile:'f0.ts'},'cached');assert.equal(runs,2,'matching file cache must not call provider');
 await assert.rejects(service.prepare({...selection,purpose:'file',targetFile:'../foreign.ts'}),/file|path/i);
 fingerprint='b';await assert.rejects(service.setIncluded({scope,included:true}),/stale|changed/i);assert.equal(saved.included,false);
 await run({purpose:'file',targetFile:'f0.ts'},'stale');assert.equal(runs,3);
});
