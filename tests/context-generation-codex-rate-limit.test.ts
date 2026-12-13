import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {scratch} from './scratch';
import {createGenerationService} from '../src/main/context-generation/service';
import {GenerationStore} from '../src/main/context-generation/store';
import {decodeProviderOutput,runTextGeneration} from '../src/main/context-generation/process';
import {CodexRateLimitError} from '../src/main/context-generation/rate-limit';

test('Codex pauses the file queue on 429 and resumes saved work after restart',{timeout:15000},async t=>{
 const directory=await mkdtemp(scratch('codex-rate-limit-'));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 const root=join(directory,'repo'),userData=join(directory,'data');
 await mkdir(root);
 await mkdir(userData);
 const cli=join(directory,'codex'),receipt=join(directory,'receipt'),mode=join(directory,'mode');
 await writeFile(mode,'limited');
 await writeFile(cli,`#!${process.execPath}
const fs=require('node:fs');
if(process.argv[2]==='--version'){console.log('codex-cli 0.175.0');process.exit(0);}
let input='';
process.stdin.on('data',data=>input+=data);
process.stdin.on('end',()=>{
 const file=/FILE "([^"]+)"/.exec(input)?.[1];
 fs.appendFileSync(${JSON.stringify(receipt)},(file||'briefing')+'\\n');
 const emit=value=>console.log(JSON.stringify(value));
 if(file==='b.ts'&&fs.readFileSync(${JSON.stringify(mode)},'utf8')==='limited'){
  emit({type:'error',message:'Reconnecting... 1/5'});
  emit({type:'turn.failed',error:{message:'exceeded retry limit, last status: 429 Too Many Requests'}});
  process.exitCode=1;
  return;
 }
 if(file)emit({type:'error',message:'Reconnecting... 1/5 (last status: 429 Too Many Requests)'});
 const claim={t:'Explains '+file,l:[1]};
 emit({type:'item.completed',item:{type:'agent_message',text:file?JSON.stringify({role:'Model',what:claim,why:claim,flow:[claim]}):'# Fixture briefing'}});
 emit({type:'turn.completed'});
});
`,{mode:0o700});
 const files=['a.ts','b.ts','c.ts'].map(path=>({path,body:'export const answer = 42;',startLine:1}));
 const scope={repositoryToken:'repo',comparisonToken:'branch'};
 const metadata={scope,fingerprint:'a'.repeat(64),label:'Fixture branch',sources:[]};
 const guard=()=>{};
 const open=async()=>{
  const store=await GenerationStore.open(userData,root,'fixed',guard);
  return createGenerationService({
   currentScope:()=>scope,
   describe:async()=>({...metadata,files:files.map(({path,body})=>({path,lines:1,bytes:Buffer.byteLength(body)})),backgroundBytes:0}),
   capture:async selection=>({...metadata,background:'',files:files.filter(file=>!selection.targetFile||file.path===selection.targetFile)}),
   run:(provider,input,signal)=>runTextGeneration({provider,executable:cli,scratch:directory},input,signal),
   markdownLocation:markdown=>store.markdownPath(markdown),
   persist:(value,check)=>store.write(value,check??guard),
   load:scope=>store.read(scope,guard),
   backgroundFiles:true
  });
 };
 let service=await open();
 const poll=async(predicate:(state:Awaited<ReturnType<typeof service.load>>)=>boolean)=>{
  for(let i=0;i<200;i++){
   const state=await service.load({scope});
   if(predicate(state))return state;
   await new Promise(resolve=>setTimeout(resolve,30));
  }
  assert.fail('Timed out waiting for background progress');
 };
 const calls=async()=> (await readFile(receipt,'utf8')).trim().split('\n');
 try{
  const plan=await service.prepare({scope,provider:'codex',purpose:'briefing',sourceIds:[],includeBackground:true});
  const preview=await service.generate({scope,planId:plan.id,requestId:'briefing',consent:true});
  await service.accept({scope,previewId:preview.id});
  const paused=await poll(state=>!!state.background?.rateLimited&&!state.background.running);
  assert.deepEqual(paused.background,{done:1,total:3,running:false,rateLimited:true});
  assert.deepEqual(await calls(),['briefing','a.ts','b.ts']);

  service.dispose();
  service=await open();
  const reloaded=await poll(state=>!!state.quickFiles&&!state.background?.running);
  assert.deepEqual(reloaded.background,paused.background);
  assert.deepEqual(await calls(),['briefing','a.ts','b.ts'],'loading never retries a paused queue');

  await writeFile(mode,'available');
  await service.resumeBackground!({scope,consent:true});
  const complete=await poll(state=>state.background?.done===3&&!state.background.running);
  assert.equal(complete.accepted?.markdown,paused.accepted?.markdown);
  assert.equal(complete.accepted?.backgroundPaused,undefined);
  assert.deepEqual(await calls(),['briefing','a.ts','b.ts','b.ts','c.ts']);
 }finally{
  service.dispose();
 }
});

test('Codex reports usage limits embedded in a successful CLI exit as a typed failure',()=>{
 const events=[{type:'error',message:'Reconnecting... 1/5'},{type:'turn.failed',error:{code:'usage_limit_reached'}}];
 assert.throws(()=>decodeProviderOutput('codex',events.map(event=>JSON.stringify(event)).join('\n')),CodexRateLimitError);
});
