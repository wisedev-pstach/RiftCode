import {scratch} from './scratch';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createContextService} from '../src/main/context/service';
import {createNativeGenerationService} from '../src/main/context-generation/native';

test('focused native capture reads only selected pinned file and preserves all authorized Context',async()=>{
 const base=await mkdtemp(scratch('context-fast-'));let local:any,native:any;const originalPath=process.env.PATH;
 try{
  const repo=join(base,'repo');await mkdir(repo);
  const gitExe=execFileSync('which',['git'],{encoding:'utf8'}).trim();
  const git=(...args:string[])=>execFileSync(gitExe,args,{cwd:repo,encoding:'utf8'}).trim();
  git('init','-q');for(let i=0;i<85;i++)await writeFile(join(repo,`f${i}.ts`),`export const value${i}=1;`);git('add','.');git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','one');
  const revision=git('rev-parse','HEAD');const snapshot:any={root:repo,name:'Fixture',branch:'feature',comparisonId:'current-branch',targetBranch:'refs/heads/main',startRevision:revision,endRevision:revision,files:Array.from({length:85},(_,i)=>({path:`f${i}.ts`,status:'modified'})),updatedAt:1};const binding:any={key:'native-one',epoch:'one',snapshot};
  let calls=0;const inputs:string[]=[];const sessions:(boolean|undefined)[]=[];const adapter:any={providers:[{id:'claude',available:true,reason:'harmless fixture'}],run:async(_p:string,input:string,_s:any,_m:any,_a:any,root:string,_schema:unknown,_fast:boolean,freshSession?:boolean)=>{calls++;inputs.push(input);sessions.push(freshSession);assert.equal(await readFile(join(root,'f0.ts'),'utf8'),'export const value0=1;');const c={text:'Defines a value.',evidence:[{path:'f0.ts',line:1}],uncertainty:null};return JSON.stringify({purpose:c,priorities:[],files:[{path:'f0.ts',role:'Model',what:c,purpose:c,placement:c,watchFor:c}]});}};
  local=await createContextService({userData:base,getRepository:()=>({snapshot,epoch:'one'}),chooseReference:async()=>null});const d:any=await local.discover({requestId:'one'});const scope=d.scope;
  let sources=[{id:'provided',label:'Provided',body:'ALL_AUTHORIZED_CONTEXT'}];
  native=await createNativeGenerationService({userData:base,binding,getBinding:()=>binding,local:async()=>local,sources:async()=>sources,background:async()=>'MANUAL_CONTEXT',adapter});
  const run=async(id:string,refresh?:true)=>{const plan=await native.prepare({scope,provider:'claude',purpose:'file',targetFile:'f0.ts',allSources:true,sourceIds:[],includeBackground:true,...(refresh?{refresh}:{})});const preview=await native.generate({scope,planId:plan.id,requestId:id,consent:true});return native.accept({scope,previewId:preview.id});};
  const bin=join(base,'bin'),receipt=join(base,'git-reads.jsonl');await mkdir(bin);await writeFile(join(bin,'git'),`#!${process.execPath}\nconst fs=require('fs'),cp=require('child_process');fs.appendFileSync(${JSON.stringify(receipt)},JSON.stringify(process.argv.slice(2))+'\\n');const r=cp.spawnSync(${JSON.stringify(gitExe)},process.argv.slice(2),{stdio:'inherit'});process.exit(r.status??1);`,{mode:0o700});process.env.PATH=bin+':'+originalPath;
  const started=performance.now();await run('focused');const elapsedMs=performance.now()-started;assert.equal(calls,1);assert.ok(inputs[0].includes('ALL_AUTHORIZED_CONTEXT'));assert.ok(inputs[0].includes('MANUAL_CONTEXT'));
  const reads=(await readFile(receipt,'utf8')).trim().split('\n').map(x=>JSON.parse(x));console.log(JSON.stringify({fixture:'85-file-pinned-comparison',elapsedMs,gitCommands:reads.length,providerInvocationsForFile:calls}));assert.equal(reads.filter((a:string[])=>a[0]==='ls-tree').length,1,'one target read, not 85 files at each prepare/generate/check/accept');assert.equal(reads.length,3);
  await run('cached');assert.equal(calls,1);sources=[{...sources[0],body:'CHANGED_AUTHORIZED_CONTEXT'}];await run('source-changed');assert.equal(calls,1,'a saved explanation is never redone automatically');
  await run('recreate',true);assert.equal(calls,2,'recreate on request');assert.deepEqual(sessions,[undefined,true]);
  assert.match(inputs[1],/CHANGED_AUTHORIZED_CONTEXT/);assert.doesNotMatch(inputs[1],/ALL_AUTHORIZED_CONTEXT|Defines a value/);
  assert.equal((await readFile(receipt,'utf8')).trim().split('\n').length,3,'pinned immutable bytes may be reused but source identity is rechecked');
 }finally{process.env.PATH=originalPath;await native?.dispose();await local?.dispose();await rm(base,{recursive:true,force:true});}
});

test('live comparison uses target-only bytes, target-independent fingerprint and fences unrelated code edits',async()=>{
 const base=await mkdtemp(scratch('context-live-file-'));let local:any,native:any;try{
  const repo=join(base,'repo');await mkdir(repo);await writeFile(join(repo,'a.ts'),'export const a=1;');await writeFile(join(repo,'b.ts'),'export const b=1;');await writeFile(join(repo,'unread.ts'),'\0UNRELATED_BINARY_MUST_NOT_BE_READ');
  const snapshot:any={root:repo,name:'Fixture',branch:'feature',comparisonId:'working-tree',targetBranch:null,startRevision:null,endRevision:null,files:['a.ts','b.ts','unread.ts'].map(path=>({path,status:'untracked'})),updatedAt:1};const binding:any={key:'live',epoch:'one',snapshot};
  local=await createContextService({userData:base,getRepository:()=>({snapshot,epoch:'one'}),chooseReference:async()=>null});const d:any=await local.discover({requestId:'live'});const scope=d.scope;
  let calls=0;native=await createNativeGenerationService({userData:base,binding,getBinding:()=>binding,local:async()=>local,sources:async()=>[],background:async()=>'',adapter:{providers:[{id:'claude',available:true,reason:'fixture'}],run:async(_p,input,_s,_m,_a,root)=>{calls++;assert.deepEqual(await readdir(root!),['a.ts']);const c={text:'Defines a',evidence:[{path:'a.ts',line:1}],uncertainty:null};return JSON.stringify({purpose:c,priorities:[],files:[{path:'a.ts',role:'Model',what:c,purpose:c,placement:c,watchFor:c}]});}}});
  const selection:any={scope,provider:'claude',purpose:'file',targetFile:'a.ts',sourceIds:[],includeBackground:false};const start=performance.now();const a=await native.prepare(selection),b=await native.prepare({...selection,targetFile:'b.ts'});assert.equal(a.fingerprint,b.fingerprint,'switching targets must not invalidate previously cached files');const preview=await native.generate({scope,planId:a.id,requestId:'live',consent:true});assert.equal(calls,1);await writeFile(join(repo,'b.ts'),'export const b=2;');const late=await native.accept({scope,previewId:preview.id});assert.equal(late.fingerprint,preview.fingerprint,'an edit after the run saves the result with the fingerprint it was made from (loads as outdated)');const next=await native.prepare(selection);assert.notEqual(next.fingerprint,a.fingerprint);console.log(JSON.stringify({fixture:'live-target-only',elapsedMs:performance.now()-start,providerInvocations:calls,materializedFiles:1}));
 }finally{await native?.dispose();await local?.dispose();await rm(base,{recursive:true,force:true});}
});
