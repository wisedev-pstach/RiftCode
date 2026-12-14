import {test} from 'node:test';import assert from 'node:assert/strict';
import {lstat,mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';import {realpathSync} from 'node:fs';import {execFileSync} from 'node:child_process';
import {createContextService,type ContextService} from '../src/main/context/service';import {createNativeGenerationService,type NativeGenerationAdapter,type NativeGenerationService} from '../src/main/context-generation/native';import {createProviderManagedAdapter} from '../src/main/context-generation/provider-adapter';import {claudeRequiredFlags} from '../src/main/context-generation/process';
import {hash} from '../src/main/context/io';
import type {Grant} from '../src/main/context/grants';
import type {RepositorySnapshot} from '../src/shared/contracts';

// End to end through the native service and a warm stream-json CLI fixture: after a briefing, the
// background queue must explain and save every remaining file without any click.
test('native background queue explains and saves every file through warm sessions',async()=>{
 const base=await mkdtemp(join(realpathSync(tmpdir()),'background-native-'));let native:any,local:any,adapter:any;try{
 const repo=join(base,'repo');await mkdir(repo);const paths=Array.from({length:8},(_,i)=>`src/f${i}.ts`);await mkdir(join(repo,'src'));
 for(const [i,p] of paths.entries())await writeFile(join(repo,p),`export const v${i}=${i};\n`);
 const git=(...args:string[])=>execFileSync('git',args,{cwd:repo,encoding:'utf8',env:{...process.env,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'}}).trim();git('init','-q');git('add','.');git('-c','user.name=F','-c','user.email=f@example.invalid','commit','-qm','f');const revision=git('rev-parse','HEAD');
 const snapshot:any={root:repo,name:'Fixture',branch:'main',comparisonId:'fixed',targetBranch:null,startRevision:revision,endRevision:revision,files:paths.map(path=>({path,status:'modified'})),updatedAt:1};const binding={key:'owned',epoch:'one',snapshot};
 local=await createContextService({userData:base,getRepository:()=>({snapshot,epoch:'one'}),chooseReference:async()=>null});const discovery=await local.discover({requestId:'test'});const scope=(discovery as any).scope;
 const exe=join(base,'cli');
 await writeFile(exe,`#!${process.execPath}
if(process.argv[2]==='--version'){console.log('2.1.341 (Claude Code)');process.exit(0)}
if(process.argv[2]==='--help'){console.log(${JSON.stringify(claudeRequiredFlags.join(' ')+' --effort --input-format --verbose --output-format')});process.exit(0)}
const answer=input=>{const m=/FILE "([^"]+)"/.exec(input);if(!m)return '# Briefing\\n\\nFixture briefing.';const c={t:'Explains '+m[1],l:[1]};return JSON.stringify({role:'Model',what:c,why:c,flow:[c],risks:[]});};
if(process.argv.includes('stream-json')){let buf='';process.stdin.on('data',d=>{buf+=d;let i;while((i=buf.indexOf('\\n'))>=0){const line=buf.slice(0,i);buf=buf.slice(i+1);if(!line.trim())continue;const msg=JSON.parse(line);setTimeout(()=>console.log(JSON.stringify({type:'result',subtype:'success',result:answer(msg.message.content)})),20);}});}
else{let input='';process.stdin.on('data',x=>input+=x);process.stdin.on('end',()=>console.log(JSON.stringify({type:'result',subtype:'success',result:answer(input)})));}
`,{mode:0o700});
 adapter=await createProviderManagedAdapter({root:repo,scratch:base,resolve:async p=>p==='claude'?exe:null});
 native=await createNativeGenerationService({userData:base,binding,getBinding:()=>binding,local:async()=>local,sources:async()=>[{id:'notes',label:'Notes',body:'NOTES'}],background:async()=>'BACKGROUND',adapter});
 const plan=await native.prepare({scope,provider:'claude',purpose:'briefing',allSources:true,sourceIds:[],includeBackground:true});
 const preview=await native.generate({scope,planId:plan.id,requestId:'b',consent:true});await native.accept({scope,previewId:preview.id});
 let state:any;for(let i=0;i<200;i++){state=await native.load({scope});if(state.accepted.content.files.length===paths.length&&state.participation)break;await new Promise(r=>setTimeout(r,100));}
 assert.deepEqual(state.background&&[state.background.done,state.background.total],[paths.length,paths.length],'every file explained in the background');
 assert.ok(state.accepted.content.files.every((f:any)=>Array.isArray(f.risks)));
 assert.ok(state.quickFiles?.length===paths.length);assert.ok(state.participation);
 }finally{await native?.dispose?.();await adapter?.dispose?.();await local?.dispose?.();await rm(base,{recursive:true,force:true});}
});

test('reopening after a device renumbering repairs the PR grant and resumes only unfinished files',
 {skip: process.getuid === undefined}, async () => {
 const base = await mkdtemp(join(realpathSync(tmpdir()), 'background-pr-restart-'));
 let native: NativeGenerationService | undefined;
 let local: ContextService | undefined;
 try {
  const repo = join(base, 'repo');
  const cache = join(base, 'devops-context');
  const prPath = join(cache, 'pull-request-42-0123456789abcdef.md');
  const paths = ['first.ts', 'second.ts'];
  await mkdir(repo);
  execFileSync('git', ['init', '-q'], {cwd: repo, env: {...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1'}});
  await mkdir(cache, {mode: 0o700});
  await writeFile(prPath, '# Pull request 42: Example requirement\n', {mode: 0o600});
  for (const path of paths) await writeFile(join(repo, path), 'export const count = 1;\n');
  const snapshot = {
   root: repo, name: 'Fixture', branch: 'main', comparisonId: 'working-tree', targetBranch: null,
   startRevision: null, endRevision: null, files: paths.map(path => ({path, status: 'modified'})), updatedAt: 1
  } as RepositorySnapshot;
  const binding = {key: 'owned', epoch: 'one', snapshot};
  const localOptions = {
   userData: base, getRepository: () => ({snapshot, epoch: 'one'}), chooseReference: async () => prPath
  };
  let reopened = false;
  const calls: string[] = [];
  const adapter: NativeGenerationAdapter = {
   providers: [{id: 'codex', available: true}],
   async run(_provider, input, signal) {
    const request = /FILE "([^"]+)"/.exec(input);
    if (!request) {
     calls.push('briefing');
     return 'Example branch briefing';
    }
    const [, path] = request;
    calls.push(path);
    const source = /"id":"([a-f0-9]{64})","label":"Local attached content/.exec(input);
    assert.ok(source);
    assert.match(input, /Example requirement/);
    if (!reopened && path === paths[1]) {
     return new Promise((_, reject) => {
      if (signal.aborted) reject(new Error('Cancelled for restart'));
      else signal.addEventListener('abort', () => reject(new Error('Cancelled for restart')), {once: true});
     });
    }
    const claim = {t: 'Implements the example requirement.', l: [1], s: [source[1]]};
    return JSON.stringify({role: 'Model', what: claim, why: claim, flow: [claim], risks: []});
   }
  };
  const openNative = (service: ContextService) => createNativeGenerationService({
   userData: base, binding, getBinding: () => binding, local: async () => service, adapter,
   async sources() {
    const found = await service.discover({requestId: 'evidence-discovery'});
    assert.ok(found.ok);
    const evidence = await service.generationEvidence({scope: found.scope, requestId: 'generation-evidence'});
    assert.ok(evidence.ok, !evidence.ok ? evidence.message : '');
    return evidence.value.sources;
   },
   background: async () => ''
  });
  local = await createContextService(localOptions);
  const initial = await local.discover({requestId: 'initial'});
  assert.ok(initial.ok);
  const picked = await local.chooseReference({scope: initial.scope, requestId: 'pick', kind: 'file'});
  assert.ok(picked.ok && picked.value);
  native = await openNative(local);
  const scope = initial.scope;
  const plan = await native.prepare({scope, provider: 'codex', purpose: 'briefing', allSources: true, sourceIds: [], includeBackground: true});
  const preview = await native.generate({scope, planId: plan.id, requestId: 'brief', consent: true});
  await native.accept({scope, previewId: preview.id});
  let state = await native.load({scope});
  for (let attempt = 0; state.background?.done !== 1 && attempt < 100; attempt++) {
   await new Promise(resolve => setTimeout(resolve, 20));
   state = await native.load({scope});
  }
  assert.equal(state.background?.done, 1);
  const saved = state.accepted?.content.files[0];
  assert.equal(saved?.path, paths[0]);
  assert.deepEqual(saved?.what.evidence, [{path: paths[0], line: 1}, {sourceId: plan.sourceIds[0]}]);
  await native.dispose();
  await local.dispose();

  const grantPath = join(base, 'context-local', `grants-${hash(repo)}.json`);
  const [grant]: Grant[] = JSON.parse(await readFile(grantPath, 'utf8'));
  await writeFile(grantPath, JSON.stringify([{...grant, dev: grant.dev + 1}]));
  reopened = true;
  calls.length = 0;
  local = await createContextService(localOptions);
  const next = await local.discover({requestId: 'reopened'});
  assert.ok(next.ok);
  assert.notDeepEqual(next.scope, scope);
  assert.equal(next.value.sources.find(source => source.id === picked.value!.referenceId)?.state, 'readable');
  const [repaired]: Grant[] = JSON.parse(await readFile(grantPath, 'utf8'));
  assert.deepEqual(repaired, {...grant, dev: (await lstat(prPath)).dev});

  native = await openNative(local);
  state = await native.load({scope: next.scope});
  for (let attempt = 0; state.background?.done !== 2 && attempt < 100; attempt++) {
   await new Promise(resolve => setTimeout(resolve, 20));
   state = await native.load({scope: next.scope});
  }
  assert.equal(state.background?.done, 2);
  assert.equal(state.accepted?.id, preview.id);
  assert.deepEqual(state.accepted?.content.files[0], saved);
  assert.deepEqual(state.accepted?.content.files[1].what.evidence, [{path: paths[1], line: 1}]);
  assert.match(state.accepted?.content.files[1].what.uncertainty ?? '', /source citations are unavailable/);
  assert.deepEqual(calls, [paths[1]]);
 } finally {
  await native?.dispose();
  await local?.dispose();
  await rm(base, {recursive: true, force: true});
 }
});
