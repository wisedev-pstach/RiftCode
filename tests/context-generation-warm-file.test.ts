import {test} from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {claudeRequiredFlags} from '../src/main/context-generation/process';
import {createProviderManagedAdapter} from '../src/main/context-generation/provider-adapter';
import {decodeFileExplanation} from '../src/main/context-generation/service';
import {FILE_REQUEST_SEPARATOR} from '../src/main/context-generation/warm-session';

const scope={repositoryToken:'r',comparisonToken:'c'};
const bundle={scope,fingerprint:'x',label:'test',files:[{path:'a.ts',body:'export const a=1;\nexport const b=2;',startLine:1}],sources:[{id:'notes',label:'Notes',body:'n'}],background:''};

test('fast file explanations reuse one started, tool-less Claude session across files',async()=>{
 const root=await mkdtemp(join(tmpdir(),'rift-warm-'));let adapter:any;
 try{
  const exe=join(root,'cli'),spawns=join(root,'spawns'),turns=join(root,'turns');
  await writeFile(exe,`#!${process.execPath}
const fs=require('fs');
if(process.argv[2]==='--version'){console.log('2.1.341 (Claude Code)');process.exit(0)}
if(process.argv[2]==='--help'){console.log(${JSON.stringify(claudeRequiredFlags.join(' ')+' --effort --input-format --verbose')});process.exit(0)}
fs.appendFileSync(${JSON.stringify(spawns)},JSON.stringify(process.argv.slice(2))+'\\n');
let buf='';process.stdin.on('data',d=>{buf+=d;let i;while((i=buf.indexOf('\\n'))>=0){const line=buf.slice(0,i);buf=buf.slice(i+1);const m=JSON.parse(line);fs.appendFileSync(${JSON.stringify(turns)},JSON.stringify(m.message.content)+'\\n');
 const c={t:'Defines a.',l:[1,99]};console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,result:JSON.stringify({role:'Model',what:c,why:{t:'Exports values.',l:[2],s:['notes','unknown']},where:{t:'Leaf module.',l:[],u:'Callers not shown.'},watch:{t:'None.'},flow:[c]})}));}});
`,{mode:0o700});
  const config=join(root,'claude-config');await mkdir(config);await writeFile(join(config,'settings.json'),JSON.stringify({model:'session-model'}));const previousConfig=process.env.CLAUDE_CONFIG_DIR;process.env.CLAUDE_CONFIG_DIR=config;
  try{
  adapter=await createProviderManagedAdapter({root,scratch:root,resolve:async p=>p==='claude'?exe:null});
  await adapter.prewarm('claude');
  const ask=(shared:string,file:string)=>adapter.run('claude',shared+FILE_REQUEST_SEPARATOR+file,new AbortController().signal,undefined,undefined,undefined,undefined,true);
  const first=decodeFileExplanation(await ask('SHARED_ONE','FILE_A'),bundle);
  await ask('SHARED_ONE','FILE_B');
  // The second idle process can start after the first has served both turns.
  for(let i=0;i<100&&(await readFile(spawns,'utf8')).trim().split('\n').length<2;i++)
   await new Promise(resolve=>setTimeout(resolve,20));
  const spawned=(await readFile(spawns,'utf8')).trim().split('\n').map(l=>JSON.parse(l));
  assert.equal(spawned.length,2,'two prewarmed sessions are reused, not restarted per file');
  const argv=spawned[0];assert.equal(argv[argv.indexOf('--tools')+1],'');assert.equal(argv[argv.indexOf('--model')+1],'session-model','uses the model from the user Claude settings');assert.ok(argv.includes('stream-json'));assert.equal(argv[argv.indexOf('--effort')+1],'low');
  const sent=(await readFile(turns,'utf8')).trim().split('\n').map(l=>JSON.parse(l));
  assert.match(sent[0],/SHARED_ONE[\s\S]*FILE_A/);assert.doesNotMatch(sent[1],/SHARED_ONE/,'shared Context is sent once per session');assert.match(sent[1],/FILE_B/);
  await ask('SHARED_TWO','FILE_C');
  assert.equal((await readFile(spawns,'utf8')).trim().split('\n').length,2,'changed shared Context uses the other started session');
  assert.match((await readFile(turns,'utf8')).trim().split('\n').map(l=>JSON.parse(l))[2],/SHARED_TWO[\s\S]*FILE_C/);
  await ask('SHARED_THREE','FILE_D');
  assert.equal((await readFile(spawns,'utf8')).trim().split('\n').length,3,'a third shared Context replaces an idle session');
  // Compact output expands into the cited structure; invalid citations are dropped, not fatal.
  const file=first.files[0];
  assert.deepEqual(file.what.evidence,[{path:'a.ts',line:1}]);
  assert.deepEqual(file.purpose.evidence,[{path:'a.ts',line:2},{sourceId:'notes'}]);
  assert.equal(file.placement.uncertainty,'Callers not shown.');
  assert.equal(file.watchFor.uncertainty,'Not cited by the agent.');
  assert.equal(file.flows?.length,1);
  }finally{if(previousConfig===undefined)delete process.env.CLAUDE_CONFIG_DIR;else process.env.CLAUDE_CONFIG_DIR=previousConfig;}
 }finally{await adapter?.dispose();await rm(root,{recursive:true,force:true});}
});

test('cancelling a warm turn retires the session so no late result is reused',async()=>{
 const root=await mkdtemp(join(tmpdir(),'rift-warm-cancel-'));let adapter:any;
 try{
  const exe=join(root,'cli'),spawns=join(root,'spawns');
  await writeFile(exe,`#!${process.execPath}
const fs=require('fs');
if(process.argv[2]==='--version'){console.log('2.1.341 (Claude Code)');process.exit(0)}
if(process.argv[2]==='--help'){console.log(${JSON.stringify(claudeRequiredFlags.join(' ')+' --input-format --verbose')});process.exit(0)}
fs.appendFileSync(${JSON.stringify(spawns)},'spawn\\n');process.stdin.on('data',()=>{});setInterval(()=>{},1000);
`,{mode:0o700});
  adapter=await createProviderManagedAdapter({root,scratch:root,resolve:async p=>p==='claude'?exe:null});
  const spawnedCount=async()=>{try{return (await readFile(spawns,'utf8')).trim().split('\n').length;}catch{return 0;}};
  const abortAfterSpawn=async(controller:AbortController,count:number)=>{while(await spawnedCount()<count)await new Promise(r=>setTimeout(r,20));await new Promise(r=>setTimeout(r,50));controller.abort();};
  const controller=new AbortController();
  const pending=adapter.run('claude','S'+FILE_REQUEST_SEPARATOR+'F',controller.signal,undefined,undefined,undefined,undefined,true);
  void abortAfterSpawn(controller,1);
  await assert.rejects(pending,/cancelled/);
  const again=new AbortController();const next=adapter.run('claude','S'+FILE_REQUEST_SEPARATOR+'G',again.signal,undefined,undefined,undefined,undefined,true);
  void abortAfterSpawn(again,2);await assert.rejects(next,/cancelled/);
  assert.equal((await readFile(spawns,'utf8')).trim().split('\n').length,2);
 }finally{await adapter?.dispose();await rm(root,{recursive:true,force:true});}
});

test('after a briefing, remaining files are explained in the background and a clicked file reuses that work',async()=>{
 const {createGenerationService}=await import('../src/main/context-generation/service');
 const files=['a.ts','b.ts','c.ts'].map(path=>({path,body:`export const ${path[0]}=1;`,startLine:1}));
 const full={scope,fingerprint:'fp',label:'branch',files,sources:[],background:''};
 let saved:any={coverage:{files:files.map(f=>({path:f.path,lines:1,bytes:10})),sources:[],backgroundBytes:0},selection:{scope,provider:'claude',purpose:'briefing',sourceIds:[],includeBackground:true},id:'one',scope,fingerprint:'fp',label:'branch',provider:'claude',createdAt:1,markdown:'Briefing',content:{purpose:{text:'x',evidence:[],uncertainty:'u'},priorities:[],files:[]},included:false};
 const runs:string[]=[];let release:(()=>void)|null=null;
 const service=createGenerationService({currentScope:()=>scope,
  describe:async()=>({scope,fingerprint:'fp',label:'branch',files:files.map(f=>({path:f.path,lines:1,bytes:10})),sources:[],backgroundBytes:0}),
  capture:async()=>structuredClone(full),
  run:async(_p,_input,_s,_m,_a,bundle)=>{const path=bundle!.files[0].path;runs.push(path);if(path!=='a.ts')await new Promise<void>(r=>{const previous=release;release=()=>{previous?.();r();};});const c={t:`Explains ${path}`,l:[1]};return JSON.stringify({role:'Model',what:c,why:c,where:c,watch:c,flow:[c]});},
  persist:async v=>{saved=structuredClone(v);},load:async()=>structuredClone(saved),backgroundFiles:true});
 await service.load({scope});
 while(runs.length<3||saved.content.files.length<1)await new Promise(r=>setTimeout(r,5));
 assert.deepEqual([...runs].sort(),['a.ts','b.ts','c.ts'],'three files are explained in parallel');assert.deepEqual(saved.content.files.map((f:any)=>f.path),['a.ts'],'first background result is saved');
 const state=await service.load({scope});assert.equal(state.quickFiles?.length,3,'instant summaries exist for every file');assert.deepEqual(state.background,{done:1,total:3,running:true});
 // The user opens b.ts while the background is explaining it: no second provider call.
 const plan=await service.prepare({scope,provider:'claude',purpose:'file',targetFile:'b.ts',sourceIds:[],includeBackground:true});
 const preview=service.generate({scope,planId:plan.id,requestId:'click',consent:true});
 await new Promise(r=>setTimeout(r,20));release!();
 const value=await preview;assert.ok(value.content.files.some(f=>f.path==='b.ts'));
 await service.accept({scope,previewId:value.id});
 while(saved.content.files.length<3)await new Promise(r=>setTimeout(r,5));
 assert.deepEqual(runs.filter(p=>p==='b.ts').length,1,'clicked file waited for the background explanation');
 assert.deepEqual(saved.content.files.map((f:any)=>f.path).sort(),['a.ts','b.ts','c.ts'],'accept merged background results');
 service.dispose();
});

test('a file opened while the queue runs is taken next by a background worker, not a new session',async()=>{
 const {createGenerationService}=await import('../src/main/context-generation/service');
 const files=Array.from({length:9},(_,i)=>({path:`f${i}.ts`,body:`export const v${i}=1;`,startLine:1}));
 let saved:any={coverage:{files:files.map(f=>({path:f.path,lines:1,bytes:10})),sources:[],backgroundBytes:0},selection:{scope,provider:'claude',purpose:'briefing',sourceIds:[],includeBackground:true},id:'one',scope,fingerprint:'fp',label:'branch',provider:'claude',createdAt:1,markdown:'Briefing',content:{purpose:{text:'x',evidence:[],uncertainty:'u'},priorities:[],files:[]},included:false};
 const order:string[]=[];const gates:(()=>void)[]=[];
 const service=createGenerationService({currentScope:()=>scope,
  describe:async()=>({scope,fingerprint:'fp',label:'branch',files:files.map(f=>({path:f.path,lines:1,bytes:10})),sources:[],backgroundBytes:0}),
  capture:async()=>({scope,fingerprint:'fp',label:'branch',files,sources:[],background:''}),
  run:async(_p,_i,_s,_m,_a,bundle)=>{const path=bundle!.files[0].path;order.push(path);await new Promise<void>(r=>gates.push(r));const c={t:`Explains ${path}`,l:[1]};return JSON.stringify({role:'Model',what:c,why:c,where:c,watch:c,flow:[c]});},
  persist:async v=>{saved=structuredClone(v);},load:async()=>structuredClone(saved),backgroundFiles:true});
 await service.load({scope});
 while(order.length<6)await new Promise(r=>setTimeout(r,5));
 assert.deepEqual(order,['f0.ts','f1.ts','f2.ts','f3.ts','f4.ts','f5.ts'],'six workers run in parallel');
 const plan=await service.prepare({scope,provider:'claude',purpose:'file',targetFile:'f8.ts',sourceIds:[],includeBackground:true});
 const click=service.generate({scope,planId:plan.id,requestId:'click',consent:true});
 await new Promise(r=>setTimeout(r,30));assert.equal(order.length,6,'the click does not start an extra session');
 gates.shift()!();
 while(order.length<7)await new Promise(r=>setTimeout(r,5));
 assert.equal(order[6],'f8.ts','the opened file is next in the queue');
 while(gates.length)gates.shift()!();
 const result=await click;assert.ok(result.content.files.some(f=>f.path==='f8.ts'));
 assert.equal(order.filter(p=>p==='f8.ts').length,1);
 for(let i=0;i<200&&saved.content.files.length<9;i++){while(gates.length)gates.shift()!();await new Promise(r=>setTimeout(r,5));}
 service.dispose();
});
