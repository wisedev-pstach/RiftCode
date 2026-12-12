import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createGenerationService,validateSemanticContext} from '../src/main/context-generation/service';

test('briefing acceptance rechecks selected input fingerprints and cancelled late output cannot replace last good',{timeout:10000},async()=>{
 const scope={repositoryToken:'r',comparisonToken:'c'};let fingerprint='a',saved:any=null,release!:(v:string)=>void;
 const seen:any[]=[];const selection={scope,provider:'claude' as const,purpose:'briefing' as const,sourceIds:['source-unused'],includeBackground:true};
 const markdown='# Generated comparison briefing\n\nPurpose remains unknown in this fixture.';
 const service=createGenerationService({currentScope:()=>scope,describe:async(s)=>{seen.push(s);return {scope,label:'Comparison',fingerprint,files:[],sources:[{id:'source-unused',label:'Policy',bytes:1}],backgroundBytes:1};},capture:async()=>({scope,label:'Comparison',fingerprint,files:[],sources:[{id:'source-unused',label:'Policy',body:'x'}],background:'y'}),run:async()=>markdown,persist:async(v)=>{saved=v;},load:async()=>saved});
 const plan=await service.prepare(selection);const preview=await service.generate({scope,planId:plan.id,requestId:'first',consent:true});assert.equal(preview.markdown,markdown);assert.equal(preview.content.files.length,0);
 await service.accept({scope,previewId:preview.id});assert.deepEqual(seen.at(-1),selection,'accept verifies selected sources/background even without structured citations');
 fingerprint='b';assert.equal((await service.load({scope})).outdated,true);
 const p=await service.prepare(selection);const v=await service.generate({scope,planId:p.id,requestId:'next',consent:true});fingerprint='c';
 // Code edited between the run and saving: the answer is kept with the fingerprint it was made from (loads as outdated).
 const late=await service.accept({scope,previewId:v.id});assert.equal(saved.id,v.id);assert.equal(late.fingerprint,v.fingerprint);const lastGood=saved.id;
 let started!:()=>void;const runningBoundary=new Promise<void>(r=>started=r);
 const slow=createGenerationService({currentScope:()=>scope,describe:async()=>({scope,label:'x',fingerprint,files:[],sources:[],backgroundBytes:0}),capture:async()=>({scope,label:'x',fingerprint,files:[],sources:[],background:''}),run:async()=>{started();return new Promise(r=>release=r);},persist:async()=>{throw Error('must not write');},load:async()=>saved});
 const sp=await slow.prepare({...selection,sourceIds:[],includeBackground:false});const running=slow.generate({scope,planId:sp.id,requestId:'cancel',consent:true});const rejected=assert.rejects(running,/cancelled/);await runningBoundary;
 // Cancel acknowledges owned-run settlement. Release the deliberately abort-ignoring fixture before awaiting that acknowledgement.
 const cancelled=slow.cancel({requestId:'cancel'});release(markdown);await cancelled;await rejected;assert.equal(saved.id,lastGood);slow.dispose();service.dispose();
});

test('one generation per native service prevents overlapping paid process starts',{timeout:10000},async()=>{
 const scope={repositoryToken:'r',comparisonToken:'c'};let release!:(v:string)=>void,started!:()=>void;let runs=0;const runningBoundary=new Promise<void>(r=>started=r);
 const inventory={scope,fingerprint:'x',label:'x',files:[],sources:[],backgroundBytes:0};
 const service=createGenerationService({currentScope:()=>scope,describe:async()=>inventory,capture:async()=>({scope,fingerprint:'x',label:'x',files:[],sources:[],background:''}),run:async()=>{runs++;started();return new Promise(r=>release=r);},persist:async()=>{throw Error('must not persist');},load:async()=>null});const selection={scope,provider:'claude' as const,purpose:'briefing' as const,sourceIds:[],includeBackground:false};
 const p=await service.prepare(selection),q=await service.prepare(selection);const running=service.generate({scope,planId:p.id,requestId:'one',consent:true});const rejected=assert.rejects(running,/cancelled/);await runningBoundary;await assert.rejects(service.generate({scope,planId:q.id,requestId:'two',consent:true}),/already|active|progress/);
 const cancelled=service.cancel({requestId:'one'});release('# Late briefing');await cancelled;await rejected;assert.equal(runs,1);service.dispose();
});

test('explicitly shared manual background is citable evidence, not an uncitable instruction',()=>{
 const bundle={scope:{repositoryToken:'r',comparisonToken:'c'},label:'x',fingerprint:'x',files:[],sources:[],background:'Private notes expire after one day.'};const output={purpose:{text:'Time-limited private notes.',evidence:[{sourceId:'manual-background'}],uncertainty:null},priorities:[],files:[]};assert.equal(validateSemanticContext(JSON.stringify(output),bundle).purpose.evidence[0].sourceId,'manual-background');assert.throws(()=>validateSemanticContext(JSON.stringify(output),{...bundle,background:''}),/citation/);
});

test('file output cannot invent citations, omit files or hide unsupported claims',()=>{
 const bundle={scope:{repositoryToken:'r',comparisonToken:'c'},label:'x',fingerprint:'x',files:[],sources:[],background:''};
 assert.throws(()=>validateSemanticContext(JSON.stringify({purpose:{text:'Invented.',evidence:[],uncertainty:null},priorities:[],files:[]}),bundle),/uncertainty/);
 assert.throws(()=>validateSemanticContext(JSON.stringify({purpose:{text:'Invented.',evidence:[{sourceId:'unknown'}],uncertainty:null},priorities:[],files:[]}),bundle),/citation/);
 assert.throws(()=>validateSemanticContext(JSON.stringify({purpose:{text:'Unknown.',evidence:[],uncertainty:'Fixture'},priorities:[],files:[]}),{...bundle,files:[{path:'src/notes.ts',body:'value',startLine:1}]}),/one file per supplied path/);
});

test('focused file generation is consented, bounded and cited; acceptance does not opt into future prompts',{timeout:10000},async()=>{
 let runs=0,reads=0;const scope={repositoryToken:'r',comparisonToken:'c'};
 const bundle={scope,fingerprint:'code-and-source-1',label:'Working tree · 1 file',files:[{path:'src/notes.ts',body:'export const note = 1;',startLine:1}],sources:[{id:'confluence:policy',label:'Retention policy',body:'Notes must expire after one day.'}],background:''};
 const output={purpose:{text:'Time-limited notes.',evidence:[{sourceId:'confluence:policy'}],uncertainty:null},priorities:[{text:'Check expiry enforcement.',evidence:[{path:'src/notes.ts',line:1}],uncertainty:'The bounded code does not show expiry.'}],files:[{path:'src/notes.ts',role:'Model',what:{text:'Defines a note value.',evidence:[{path:'src/notes.ts',line:1}],uncertainty:null},purpose:{text:'Supports expiring notes.',evidence:[{sourceId:'confluence:policy'}],uncertainty:'Expiry implementation not shown.'},placement:{text:'A module-level value.',evidence:[{path:'src/notes.ts',line:1}],uncertainty:null},watchFor:{text:'No expiry is visible.',evidence:[{path:'src/notes.ts',line:1}],uncertainty:null}}]};
 const service=createGenerationService({currentScope:()=>scope,describe:async()=>({scope,fingerprint:bundle.fingerprint,label:bundle.label,files:[{path:'src/notes.ts',lines:1,bytes:22}],sources:[{id:'confluence:policy',label:'Retention policy',bytes:37}],backgroundBytes:0}),capture:async()=>{reads++;return bundle;},run:async(_provider,input)=>{runs++;assert.match(input,/Notes must expire/);assert.match(input,/export const note/);return '```json\n'+JSON.stringify(output)+'\n```';},persist:async()=>{},load:async()=>null});
 const plan=await service.prepare({scope,provider:'claude',purpose:'file',targetFile:'src/notes.ts',sourceIds:['confluence:policy'],includeBackground:false});assert.equal(plan.callCount,1);assert.equal(reads,0);assert.equal(runs,0);
 await assert.rejects(service.generate({scope,planId:plan.id,requestId:'no',consent:false as true}),/consent/i);assert.equal(runs,0);
 const preview=await service.generate({scope,planId:plan.id,requestId:'yes',consent:true});assert.equal(preview.content.purpose.text,'Time-limited notes.');assert.equal((await service.load({scope})).accepted,null);
 const accepted=await service.accept({scope,previewId:preview.id});assert.equal(accepted.included,false);assert.equal(accepted.content.files[0].purpose.evidence[0].sourceId,'confluence:policy');service.dispose();
});
