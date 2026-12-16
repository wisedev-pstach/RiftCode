import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,stat,readdir,rename} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createFactoryService,type FactoryService,type FactoryServiceOptions} from '../src/main/factory/service';
import type {FactoryDraftInput,FactoryWorkspaceView} from '../src/shared/factory-api';
const consent=['provider-execution','provider-config-execution','claude-print-startup'] as const;
async function fixture(body?:string){const dir=await mkdtemp(join(process.env.TMPDIR!,'factory-e2e-'));const root=join(dir,'repo');await mkdir(root);execFileSync('git',['init','-q',root]);await writeFile(join(root,'work.txt'),'dirty baseline\n');const cli=join(dir,'provider-fixture.cjs');await writeFile(cli,body??`let s='';process.stdin.on('data',x=>s+=x);process.stdin.on('end',()=>{const c=JSON.parse(s.slice(s.indexOf('\\n{"acceptedRequirements"')+1));require('node:fs').writeFileSync('work.txt',c.taskSpec.id==='a'&&c.testReceipts.length===0?'A-bad\\n':c.taskSpec.id.toUpperCase()+'-good\\n');console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,session_id:'fixture-only',result:JSON.stringify({summary:'Harmless process fixture'})}));});`);const check=join(dir,'check.cjs');await writeFile(check,`process.exit(require('node:fs').readFileSync('work.txt','utf8').includes('good')?0:1)`);const options:FactoryServiceOptions={root,userData:join(dir,'data'),resourcesRoot:join(process.cwd(),'resources'),environment:{},providerMode:'fixture',providerDiscovery:{locate:async()=>({kind:'node-cli',file:process.execPath,entrypoint:cli,validatedEntrypoint:true}),detectVersion:async()=> '2.1.259'}};const draft:FactoryDraftInput={title:'Fixture plan',requirements:'Two tasks checked independently',architecture:'One working file',diagram:'graph TD; a-->b',tasks:['a','b'].map((id,i)=>({id,title:id,description:'Implement '+id,acceptanceCriteria:['actual check passes'],dependencies:i?['a']:[],pathScope:['work.txt'],testCommandIds:['check']})),commands:[{commandId:'check',executable:process.execPath,args:[check],cwdRelative:'',timeoutMs:3000,stdoutBytes:4096,stderrBytes:4096,environmentKeys:[]}]};return {dir,root,options,draft,cleanup:()=>rm(dir,{recursive:true,force:true})};}
// Native Git/filesystem evidence can exceed 15s under CPU contention. This is only
// the test observation bound: approval.maxRunMs and terminal-state assertions stay independent.
async function wait(service:FactoryService):Promise<FactoryWorkspaceView>{const deadline=Date.now()+90000;for(;;){const v=await service.load();if(!['running','stopping'].includes(v.runState))return v;if(Date.now()>deadline)throw new Error('Fixture scheduler timed out '+JSON.stringify({state:v.runState,tasks:v.tasks,message:v.message}));await new Promise(r=>setTimeout(r,20));}}
async function approved(service:FactoryService,draft:FactoryDraftInput){const saved=await service.saveDraft(draft);return service.approve({draftRevision:saved.draftRevision,provider:'claude',consents:[...consent],maxTaskAttempts:3,maxRunMs:20000});}
test('editing an idle approved draft creates a new owned plan and retains old immutable reviews through restart',async()=>{const f=await fixture();let service=await createFactoryService(f.options);try{f.draft.tasks=f.draft.tasks.slice(0,1);await approved(service,f.draft);await service.start();const first=await wait(service);const old=await service.readRevision(first.reviews[0].id);const saved=await service.saveDraft({...f.draft,title:'Second owned plan'});assert.equal(saved.approval,null);assert.ok(saved.draftRevision>first.draftRevision,'draft revision fence must remain monotonic across owned plans');await assert.rejects(async()=>service.approve({draftRevision:first.draftRevision,provider:'claude',consents:[...consent],maxTaskAttempts:3,maxRunMs:20000}),/revision/);assert.equal(saved.draft.title,'Second owned plan');assert.equal(saved.reviews.length,1);assert.deepEqual((await service.readRevision(old.revision.id)).revision,old.revision);await service.approve({draftRevision:saved.draftRevision,provider:'claude',consents:[...consent],maxTaskAttempts:3,maxRunMs:20000});await service.start();assert.equal((await wait(service)).reviews.length,2);await service.disposeAsync();service=await createFactoryService(f.options);assert.equal((await service.load()).reviews.length,2);assert.equal((await service.readArtifact(old.changes[0].afterSourceId!)).content,'A-good\n');}finally{await service.disposeAsync();await f.cleanup();}});

test('repository-generation disposal also waits for actual approved verifier child cleanup',async()=>{const f=await fixture();let current=true;f.options.isCurrent=()=>current;f.draft.tasks=f.draft.tasks.slice(0,1);const pidFile=join(f.dir,'verifier.pid');f.draft.commands[0].args=['-e',`require('node:fs').writeFileSync(${JSON.stringify(pidFile)},String(process.pid));setInterval(()=>{},1000);`];const service=await createFactoryService(f.options);try{await approved(service,f.draft);await service.start();let pid=0;const limit=Date.now()+5000;while(!pid){try{pid=Number(await readFile(pidFile,'utf8'));}catch{}if(Date.now()>limit)throw new Error('Verifier fixture did not start');await new Promise(r=>setTimeout(r,20));}current=false;await service.disposeAsync();assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});}finally{await service.disposeAsync();await f.cleanup();}});

test('root directory replacement fences reads and disposal still kills the actual child before returning',async()=>{const f=await fixture(`require('node:fs').writeFileSync('started',String(process.pid));process.stdin.resume();setInterval(()=>{},1000);`);const service=await createFactoryService(f.options);try{await approved(service,f.draft);await service.start();let pid=0;const limit=Date.now()+5000;while(!pid){try{pid=Number(await readFile(join(f.root,'started'),'utf8'));}catch{}if(Date.now()>limit)throw new Error('Fixture did not start');await new Promise(r=>setTimeout(r,20));}await rename(f.root,join(f.dir,'original-repo'));await mkdir(f.root);await assert.rejects(service.load(),/root changed/);await service.disposeAsync();assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});}finally{await service.disposeAsync();await f.cleanup();}});

test('provider output overflow blocks and cannot launch checks or dependent tasks',async()=>{const f=await fixture(`process.stdin.resume();process.stdin.on('end',()=>{process.stdout.write('x'.repeat(1200000));setInterval(()=>{},1000);});`);const service=await createFactoryService(f.options);try{await approved(service,f.draft);await service.start();const result=await wait(service);assert.equal(result.runState,'blocked');assert.match(result.tasks[0].message,/output-overflow/);assert.equal(result.tasks[1].attempts,0);assert.equal(result.reviews.length,0);}finally{await service.disposeAsync();await f.cleanup();}});

test('architecture and plan generation apply only bounded stage keys; provider cannot grant command policy',async()=>{const f=await fixture(`let s='';process.stdin.on('data',x=>s+=x);process.stdin.on('end',()=>{const c=JSON.parse(s.slice(s.indexOf('\\n{"acceptedRequirements"')+1));const value=c.taskSpec.stage==='architecture'?{architecture:'Fixture architecture',diagram:'graph TD; a-->b'}:{title:'Generated fixture plan',tasks:JSON.parse(c.plan).tasks};console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,session_id:'fixture-planning',result:JSON.stringify(value)}));});`);const service=await createFactoryService(f.options);try{await service.saveDraft(f.draft);const architecture=await service.generate({stage:'architecture',instruction:'Architecture only',provider:'claude',consents:[...consent]});assert.equal(architecture.draft.architecture,'Fixture architecture');const plan=await service.generate({stage:'plan',instruction:'Plan tasks',provider:'claude',consents:[...consent]});assert.equal(plan.draft.title,'Generated fixture plan');assert.deepEqual(plan.draft.commands,f.draft.commands);assert.deepEqual(plan.draft.tasks,f.draft.tasks);assert.equal(plan.approval,null);assert.equal(plan.draftRevision,3);}finally{await service.disposeAsync();await f.cleanup();}});

test('planning rejects model-supplied policy and files changed by supposedly readonly provider',async()=>{const f=await fixture(`process.stdin.resume();process.stdin.on('end',()=>{require('node:fs').writeFileSync('work.txt','unexpected fixture edit');console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,session_id:'fixture-planning',result:JSON.stringify({requirements:'Not applied',approval:true})}));});`);const service=await createFactoryService(f.options);try{await service.saveDraft(f.draft);const result=await service.generate({stage:'requirements',instruction:'Read only',provider:'claude',consents:[...consent]});assert.equal(result.runState,'blocked');assert.match(result.message,/changed the worktree/);assert.equal(result.draft.requirements,f.draft.requirements);assert.equal(result.draftRevision,1);assert.equal(result.approval,null);}finally{await service.disposeAsync();await f.cleanup();}});

test('planning generation uses readonly intent, validates stage JSON, persists and never approves/runs tasks',async()=>{const f=await fixture(`let s='';process.stdin.on('data',x=>s+=x);process.stdin.on('end',()=>{const a=process.argv.slice(2);if(a[a.indexOf('--permission-mode')+1]!=='plan'){console.error('fixture requires readonly plan');process.exitCode=1;return;}console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,session_id:'planning-fixture',result:JSON.stringify({requirements:'Generated fixture requirements with questions: confirm scope?'})}));});`);const service=await createFactoryService(f.options);try{await service.saveDraft(f.draft);const v=await service.generate({stage:'requirements',instruction:'Ask scope questions',provider:'claude',consents:[...consent]});assert.equal(v.runState,'idle',v.message);assert.match(v.draft.requirements,/Generated fixture/);assert.equal(v.draftRevision,2);assert.equal(v.approval,null);assert.equal(v.reviews.length,0);assert.equal(await readFile(join(f.root,'work.txt'),'utf8'),'dirty baseline\n');}finally{await service.disposeAsync();await f.cleanup();}});

test('guided feature plan preserves edited tasks and starts only with approval of the current draft',async()=>{
 const f=await fixture(String.raw`
 let input='';process.stdin.on('data',chunk=>input+=chunk);
 process.stdin.on('end',()=>{
  const c=JSON.parse(input.slice(input.indexOf('\n{"acceptedRequirements"')+1));
  const fs=require('node:fs');
  const argv=process.argv.slice(2);
  let result;
  if(c.taskSpec.stage==='implementation-plan'){
   if(argv[argv.indexOf('--permission-mode')+1]!=='plan'||!c.taskSpec.goal.includes('existing repository')||!c.taskSpec.installedVerificationTools.includes('node'))process.exit(3);
   if(!c.acceptedRequirements.includes('Add an export action')||c.taskSpec.providedSources?.markdown)process.exit(5);
   if(c.taskSpec.instruction==='Wrong repository' || c.taskSpec.instruction==='Empty plan'){
    const reason='Open the backend repository that contains the report service.';
    result=c.taskSpec.instruction==='Wrong repository'?{blockedReason:reason}:{title:'Export',architecture:reason,diagram:'',tasks:[],commands:[]};
    console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,session_id:'guided-fixture',result:JSON.stringify(result)}));
    return;
   }
   const ids=c.taskSpec.preservedTaskIds.length?c.taskSpec.preservedTaskIds:['export','tests'];
   result={title:'Export the report',architecture:'Keep the existing report pipeline.',diagram:'',
    tasks:ids.map((id,index)=>({id,title:'Task '+id,description:'Implement '+id,acceptanceCriteria:['The check verifies output'],dependencies:index?[ids[index-1]]:[],pathScope:['work.txt'],testCommandIds:['check']})),
    commands:[{commandId:'check',tool:'node',cwdRelative:'.',args:['-e','process.exit(require("node:fs").readFileSync("work.txt","utf8").includes("good")?0:1)']}]};
  }else{
   if(c.taskSpec.id==='export'&&c.taskSpec.comment!=='Keep the existing report filters.')process.exit(4);
   if(!c.acceptedRequirements.includes('Add an export action')||!c.acceptedRequirements.includes('Only export visible rows')||!c.taskSpec.taskRevision||JSON.parse(c.plan).draftRevision!==c.taskSpec.draftRevision||c.taskSpec.checks[0]?.commandId!=='check')process.exit(6);
   console.log(JSON.stringify({type:'assistant',message:{content:[{type:'tool_use',id:'work-file',name:'Edit',input:{file_path:'work.txt',new_string:'fixture contents'}}]}}));
   fs.writeFileSync('work.txt',c.taskSpec.id+'-good\n');
   console.log(JSON.stringify({type:'user',message:{content:[{type:'tool_result',tool_use_id:'work-file',content:'fixture output'}]}}));
   result={summary:'Local fixture implementation'};
  }
  console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,session_id:'guided-fixture',result:JSON.stringify(result)}));
 });
 `);
 f.options.environment={PATH:dirname(process.execPath)};
 const specs=join(f.dir,'specs');
 await mkdir(specs);
 await writeFile(join(specs,'notes.md'),'Only export visible rows.');
 f.options.chooseContextFolder=async()=>specs;
 const service=await createFactoryService(f.options);
 try{
  const initial=await service.load();
  const folder=await service.chooseContextFolder!();
  assert.ok(folder);
  const brief=await service.saveContextDocument!({draft:{...initial.draft,sources:[folder]},draftRevision:initial.draftRevision,markdown:'# Export\nAdd an export action to the existing report.'});
  assert.equal(brief.draft.requirements,'');
  const source=brief.draft.sources!.find(source=>source.kind==='markdown')!;
  assert.equal(source.kind,'markdown');
  assert.ok('id' in source);
  assert.match(await readFile(join(f.options.userData,'factory-v1',brief.workspaceId,source.id+'.md'),'utf8'),/^# Export/);
  await assert.rejects(service.saveContextDocument!({draft:brief.draft,draftRevision:initial.draftRevision,markdown:'# Stale'}),/brief changed/);
  const request={stage:'implementation-plan' as const,kind:'feature' as const,instruction:'Plan the feature.',provider:'claude' as const,consents:[...consent]};
  for(const instruction of ['Wrong repository','Empty plan']){
   const blocked=await service.generate({...request,instruction,keepTasks:false,draftRevision:brief.draftRevision});
   assert.equal(blocked.runState,'blocked');
   assert.equal(blocked.message,'Open the backend repository that contains the report service.');
   assert.equal(blocked.draftRevision,brief.draftRevision);
   assert.deepEqual(blocked.draft,brief.draft);
  }
  const plan=await service.generate({...request,keepTasks:false,draftRevision:brief.draftRevision});
  assert.equal(plan.runState,'idle',plan.message);
  assert.equal(plan.draft.title,'Export the report');
  assert.deepEqual(plan.draft.tasks.map(t=>t.id),['export','tests']);
  assert.equal(plan.draft.commands[0].executable,process.execPath);
  assert.equal(plan.approval,null);
  assert.equal(await readFile(join(f.root,'work.txt'),'utf8'),'dirty baseline\n');
  await assert.rejects(service.start(),/approval/);

  const edited=await service.saveDraft({...plan.draft,tasks:[
   {...plan.draft.tasks[0],comment:'Keep the existing report filters.'},
   {id:'format',title:'Check CSV escaping',description:'',acceptanceCriteria:[],dependencies:[],pathScope:[],testCommandIds:[]}
  ]});
  await assert.rejects(async()=>service.generate({...request,keepTasks:true,draftRevision:plan.draftRevision}),/draft changed/);
  const completed=await service.generate({...request,keepTasks:true,draftRevision:edited.draftRevision});
  assert.equal(completed.runState,'idle',completed.message);
  assert.deepEqual(completed.draft.tasks.map(t=>t.id),['export','format']);
  assert.equal(completed.draft.tasks[0].comment,'Keep the existing report filters.');
  assert.equal(completed.draft.tasks[1].title,'Check CSV escaping');
  const approval={draftRevision:completed.draftRevision,provider:'claude' as const,consents:[...consent,'workspace-write' as const],maxTaskAttempts:1,maxRunMs:30000};
  await assert.rejects(service.approveAndStart!({...approval,draftRevision:edited.draftRevision}),/revision/);
  assert.equal(await readFile(join(f.root,'work.txt'),'utf8'),'dirty baseline\n');
  const started=await service.approveAndStart!(approval);
  assert.equal(started.runState,'running',started.message);
  assert.ok(started.approval);
  assert.equal((await service.runProgress!())?.runState,'running');
  const finished=await wait(service);
  assert.equal(finished.runState,'completed',finished.message);
  assert.deepEqual(finished.reviews.map(item=>item.taskId),['export','format']);
  assert.equal(await service.runProgress!(),null);
  const activity=await service.taskActivity!('export');
  assert.deepEqual(activity.map(({label,detail,status})=>[label,detail,status]),[
   ['Preparing the workspace snapshot',undefined,undefined],
   ['Starting Claude Code',undefined,undefined],
   ['Edit files','work.txt','done'],
   ['Run verification check','check · node','done'],
   ['Revision saved for review',undefined,undefined],
  ]);
  assert.deepEqual(await service.taskActivity!('unknown'),[]);
 }finally{await service.disposeAsync();await f.cleanup();}
});

test('implementation returns the concrete blocker and leaves later tasks unstarted',async()=>{
 const reason='The requested update belongs in the API repository. Open that repository and revise the plan.';
 const finalResult={type:'result',subtype:'success',is_error:false,session_id:'blocked-fixture',result:JSON.stringify({blockedReason:reason})};
 const f=await fixture(`process.stdin.resume();process.stdin.on('end',()=>console.log(${JSON.stringify(JSON.stringify(finalResult))}));`);
 const service=await createFactoryService(f.options);
 try{
  await approved(service,f.draft);
  await service.start();
  const result=await wait(service);
  assert.equal(result.runState,'blocked');
  assert.equal(result.message,reason);
  assert.equal(result.tasks[0].message,reason);
  assert.equal(result.tasks[1].attempts,0);
  assert.deepEqual(result.reviews,[]);
 }finally{await service.disposeAsync();await f.cleanup();}
});

test('a recovered Codex command failure remains visible while Rift independently verifies the task',async()=>{
 const f=await fixture(String.raw`
 process.stdin.resume();
 process.stdin.on('end',()=>{
  const emit=event=>console.log(JSON.stringify(event));
  emit({type:'thread.started',thread_id:'codex-fixture'});
  emit({type:'turn.started'});
  emit({type:'item.completed',item:{id:'probe',type:'command_execution',command:'dotnet build',status:'failed',exit_code:1,aggregated_output:'error CS0012: Missing reference'}});
  emit({type:'item.completed',item:{id:'format',type:'command_execution',command:'dotnet format',status:'failed',exit_code:1,
   aggregated_output:'System.Net.Sockets.SocketException (13): Permission denied\n   at System.IO.Pipes.NamedPipeServerStream.SharedServer..ctor(String path)'}});
  emit({type:'item.completed',item:{id:'python',type:'command_execution',command:'python3 render.py',status:'failed',exit_code:1,error:{message:'Command exited unsuccessfully'},aggregated_output:"KeyError: 'SchemaName'"}});
  emit({type:'error',message:'A previous command was cancelled.'});
  console.error('2026-12-14T19:45:42Z ERROR codex_core::tools: write_stdin failed because stdin is closed');
  require('node:fs').writeFileSync('work.txt','recovered-good\n');
  emit({type:'item.completed',item:{id:'final',type:'agent_message',text:JSON.stringify({summary:'Recovered from the compile probe'})}});
  emit({type:'turn.completed'});
 });`);
 f.options.providerDiscovery!.verification=(_provider,_executable,version)=>({
  version,source:'factory fixture',features:['codex-exec-json-stdin','codex-approval-on-request','codex-workspace-write']
 });
 const service=await createFactoryService(f.options);
 try{
  const saved=await service.saveDraft({...f.draft,tasks:f.draft.tasks.slice(0,1)});
  const started=await service.approveAndStart!({draftRevision:saved.draftRevision,provider:'codex',
   consents:['provider-execution','provider-config-execution','workspace-write'],maxTaskAttempts:1,maxRunMs:20000});
  assert.equal(started.runState,'running',started.message);
  const finished=await wait(service);
  assert.equal(finished.runState,'completed',finished.message);
  assert.equal(finished.reviews.length,1);
  const activity=await service.taskActivity!('a');
  assert.ok(activity.some(entry=>entry.label==='Run command'&&entry.detail==='dotnet build'&&entry.result==='exit code 1 · build error CS0012'&&entry.status==='failed'));
  assert.ok(activity.some(entry=>entry.detail==='dotnet format'&&entry.result==='exit code 1 · .NET build host pipe access denied'&&entry.status==='failed'));
  assert.ok(activity.some(entry=>entry.detail==='python3'&&entry.result==='exit code 1 · Python KeyError'&&entry.status==='failed'));
  assert.ok(activity.some(entry=>entry.label==='Run verification check'&&entry.status==='done'));
 }finally{await service.disposeAsync();await f.cleanup();}
});

test('a verbose passing check does not prevent a real formatting repair',async()=>{
 const f=await fixture(String.raw`
 let prompt='';
 process.stdin.on('data',chunk=>prompt+=chunk);
 process.stdin.on('end',()=>{
  const c=JSON.parse(prompt.slice(prompt.indexOf('\n{"acceptedRequirements"')+1));
  const repairing=c.testReceipts.length>0;
  if(repairing){
   const [passing,format]=c.testReceipts;
   if(Buffer.byteLength(prompt)>256*1024 || JSON.stringify(c.testReceipts).includes('SUCCESS_NOISE') ||
      passing.commandId!=='verbose-check'||passing.checksPassed!==true||passing.stdoutBytes<900000||
      format.commandId!=='format-t1'||format.exitCode!==2||!format.stderrExcerpt.includes('error ENDOFLINE')||
      !format.stderrExcerpt.includes('Specific diagnostic from the last line')||!format.stderrExcerpt.includes('output shortened'))process.exit(6);
  }
  require('node:fs').writeFileSync('work.txt',repairing?'formatted\r\n':'formatting needed\n');
  console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,session_id:'fixture',result:JSON.stringify({summary:'Fixture edit'})}));
 });`);
 const [command]=f.draft.commands;
 f.draft.tasks=[{...f.draft.tasks[0],testCommandIds:['verbose-check','format-t1']}];
 f.draft.commands=[
  {...command,commandId:'verbose-check',args:['-e',"process.stdout.write('SUCCESS_NOISE '.repeat(65000))"],stdoutBytes:1024*1024},
  {...command,commandId:'format-t1',args:['-e',String.raw`
   if(!require('node:fs').readFileSync('work.txt','utf8').endsWith('\r\n')){
    process.stderr.write('work.txt(1,1): error ENDOFLINE: expected CRLF\n'+'Other formatting diagnostics\n'.repeat(2100)+'Specific diagnostic from the last line\n');
    process.exitCode=2;
   }`],stderrBytes:1024*1024}
 ];
 const service=await createFactoryService(f.options);
 try{
  await approved(service,f.draft);
  await service.start();
  const final=await wait(service);
  assert.equal(final.runState,'completed',final.message);
  assert.equal(final.tasks[0].attempts,2);
  assert.equal(final.reviews.length,1);
  const diagnostics=await Promise.all(final.artifacts.filter(a=>a.kind==='receipt').map(async a=>JSON.parse((await service.readArtifact(a.id)).content)));
  assert.ok(diagnostics.some(r=>r.process.commandId==='verbose-check'&&r.checksPassed&&r.process.stdout.length>900000));
  assert.ok(diagnostics.some(r=>r.process.commandId==='format-t1'&&!r.checksPassed&&r.process.stderr.length>60000));
 }finally{await service.disposeAsync();await f.cleanup();}
});

test('disposeAsync invalidates immediately, kills real owned child even after parent generation changes, and releases writer',async()=>{const f=await fixture(`require('node:fs').writeFileSync('started',String(process.pid));process.stdin.resume();setInterval(()=>{},1000);`);let current=true;f.options.isCurrent=()=>current;const service=await createFactoryService(f.options);try{await approved(service,f.draft);await service.start();let pid=0;const limit=Date.now()+5000;while(!pid){try{pid=Number(await readFile(join(f.root,'started'),'utf8'));}catch{}if(Date.now()>limit)throw new Error('Fixture did not start');await new Promise(r=>setTimeout(r,20));}current=false;const one=service.disposeAsync();const two=service.disposeAsync();await Promise.all([one,two]);assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});await assert.rejects(service.load(),/obsolete|disposed/);current=true;const next=await createFactoryService(f.options);try{const v=await next.load();assert.equal(v.runState,'interrupted');assert.equal(v.reviews.length,0);await assert.rejects(next.start(),/reconciliation/);}finally{await next.disposeAsync();}}finally{await service.disposeAsync();await f.cleanup();}});

test('source-changing approved check requires a genuinely fresh stable receipt',async()=>{const f=await fixture();f.draft.tasks=f.draft.tasks.slice(0,1);f.draft.commands[0].args=['-e',`const fs=require('node:fs');const x=fs.readFileSync('work.txt','utf8');if(!x.includes('checked'))fs.writeFileSync('work.txt','A-good-checked\\n');`];const service=await createFactoryService(f.options);try{await approved(service,f.draft);await service.start();const final=await wait(service);assert.equal(final.runState,'completed',final.message);const diagnostics=await Promise.all(final.artifacts.filter(a=>a.kind==='receipt').map(a=>service.readArtifact(a.id)));assert.ok(diagnostics.some(a=>JSON.parse(a.content).stale===true),'stale native receipt must remain durable and reachable');const r=await service.readRevision(final.reviews[0].id);assert.equal(r.receipts[0].stale,false);assert.equal(r.receipts[0].before.fingerprint,r.revision.sourceFingerprint);assert.equal(r.receipts[0].after.fingerprint,r.revision.sourceFingerprint);assert.equal((await service.readArtifact(r.changes[0].afterSourceId!)).content,'A-good-checked\n');}finally{await service.disposeAsync();await f.cleanup();}});

test('provider executable/version change after approval requires new explicit reconciliation',async()=>{const f=await fixture();let version='2.1.259';f.options.providerDiscovery!.detectVersion=async()=>version;const service=await createFactoryService(f.options);try{await approved(service,f.draft);version='2.1.260';await service.start();const final=await wait(service);assert.equal(final.runState,'blocked');assert.match(final.message,/provider.*changed/i);assert.equal(final.reviews.length,0);assert.equal(await readFile(join(f.root,'work.txt'),'utf8'),'dirty baseline\n');}finally{await service.disposeAsync();await f.cleanup();}});

test('draft save, restart, exact approval fence and manual generation never invoke providers',async()=>{const f=await fixture();let probes=0;f.options.providerDiscovery={locate:async()=>null,detectVersion:async()=>{probes++;return '2.1.259';}};let service=await createFactoryService(f.options);try{await service.saveDraft(f.draft);await service.disposeAsync();service=await createFactoryService(f.options);assert.equal((await service.load()).draft.requirements,f.draft.requirements);assert.equal(probes,0);await assert.rejects(async()=>service.approve({draftRevision:99,provider:'claude',consents:[...consent],maxTaskAttempts:2,maxRunMs:1000}),/revision/);await assert.rejects(async()=>service.approve({draftRevision:1,provider:'claude',consents:[],maxTaskAttempts:2,maxRunMs:1000}),/consent/);assert.equal(probes,0);const generated=await service.generate({stage:'plan',instruction:'Plan safely',provider:'claude',consents:[...consent]});assert.equal(generated.runState,'blocked');assert.equal(probes,0);assert.deepEqual(generated.draft,f.draft);await assert.rejects(async()=>createFactoryService(f.options),/writer/);}finally{await service.disposeAsync();await f.cleanup();}});

test('missing CLI blocks approval honestly without worktree changes',async()=>{const f=await fixture();f.options.providerDiscovery={locate:async()=>null};const service=await createFactoryService(f.options);try{const v=await approved(service,f.draft);assert.equal(v.runState,'blocked');assert.equal(v.approval,null);assert.equal(v.reviews.length,0);assert.equal(await readFile(join(f.root,'work.txt'),'utf8'),'dirty baseline\n');}finally{await service.disposeAsync();await f.cleanup();}});

test('Stop waits for owned native fixture exit and prevents next task',async()=>{const f=await fixture(`require('node:fs').writeFileSync('started','fixture');process.stdin.resume();setInterval(()=>{},1000);`);const service=await createFactoryService(f.options);try{await approved(service,f.draft);await service.start();const limit=Date.now()+5000;for(;;){try{await stat(join(f.root,'started'));break;}catch{}if(Date.now()>limit)throw new Error('Fixture did not start');await new Promise(r=>setTimeout(r,20));}await assert.rejects(async()=>service.saveDraft(f.draft),/active/);const stopped=await service.stop();assert.equal(stopped.runState,'stopped');assert.equal(stopped.reviews.length,0);assert.equal(stopped.tasks[1].attempts,0);await assert.rejects(async()=>service.start(),/reconciliation/);}finally{await service.disposeAsync();await f.cleanup();}});

test('malformed provider JSONL blocks and failed prerequisite blocks dependent task',async()=>{const f=await fixture(`process.stdin.resume();process.stdin.on('end',()=>console.log('malformed fixture output'));`);const service=await createFactoryService(f.options);try{await approved(service,f.draft);await service.start();const final=await wait(service);assert.equal(final.runState,'blocked');assert.equal(final.tasks[1].status,'blocked');assert.equal(final.tasks[1].attempts,0);assert.equal(final.reviews.length,0);}finally{await service.disposeAsync();await f.cleanup();}});

test('real nonzero checks exhaust attempts and do not run failed dependencies',async()=>{const f=await fixture();f.draft.commands[0].args=['-e','process.exit(1)'];const service=await createFactoryService(f.options);try{await approved(service,f.draft);await service.start();const final=await wait(service);assert.equal(final.runState,'failed');assert.equal(final.tasks[0].attempts,3);assert.match(final.message,/Check “check” failed: exit code 1/);assert.ok((await service.taskActivity!('a')).some(entry=>entry.label==='Run verification check'&&entry.detail==='check · node'&&entry.result==='exit code 1'&&entry.status==='failed'));assert.equal(final.tasks[1].status,'blocked');assert.equal(final.tasks[1].attempts,0);assert.equal(final.reviews.length,0);}finally{await service.disposeAsync();await f.cleanup();}});

test('out-of-scope delta blocks immutable publication without resetting user work',async()=>{const f=await fixture();f.draft.tasks[0].pathScope=['other.txt'];const service=await createFactoryService(f.options);try{await approved(service,f.draft);await service.start();const final=await wait(service);assert.equal(final.runState,'blocked');assert.match(final.message,/scope/);assert.equal(final.reviews.length,0);assert.equal(await readFile(join(f.root,'work.txt'),'utf8'),'A-good\n');}finally{await service.disposeAsync();await f.cleanup();}});

test('external worktree changes between approval and Start require reconciliation',async()=>{const f=await fixture();const service=await createFactoryService(f.options);try{await approved(service,f.draft);await writeFile(join(f.root,'work.txt'),'external editor\n');await assert.rejects(async()=>service.start(),/External working-tree edit/);assert.equal((await service.load()).reviews.length,0);assert.equal(await readFile(join(f.root,'work.txt'),'utf8'),'external editor\n');}finally{await service.disposeAsync();await f.cleanup();}});

test('one change request starts rework and saves its own implementation summary',async()=>{
 const location='work.txt:1\nKeep the review marker.';
 const f=await fixture(`let prompt='';process.stdin.on('data',chunk=>prompt+=chunk);
 process.stdin.on('end',()=>{
  const {taskSpec}=JSON.parse(prompt.slice(prompt.indexOf('\\n{"acceptedRequirements"')+1));
  const output=taskSpec.id.toUpperCase()+'-good\\n'+(taskSpec.reviewFeedback??'');
  require('node:fs').writeFileSync('work.txt',output);
  const summary=taskSpec.reviewFeedback?'Added the review marker.':'Implemented task '+taskSpec.id+'.';
  console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,session_id:'fixture-only',result:JSON.stringify({summary})}));
 });`);
 let service=await createFactoryService(f.options);
 try{
  const git=(...args:string[])=>execFileSync('git',args,{cwd:f.root,encoding:'utf8'}).trim();
  git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--allow-empty','-m','Initial');
  const originalBranch=git('branch','--show-current'),originalHead=git('rev-parse','HEAD');
  git('add','work.txt');
  await writeFile(join(f.root,'work.txt'),'working changes\n');
  const originalIndex=git('ls-files','--stage');
  const approveFeature=async()=>{
   const saved=await service.saveDraft(f.draft);
   return service.approve({draftRevision:saved.draftRevision,provider:'claude',consents:[...consent],maxTaskAttempts:3,maxRunMs:20000,createFeatureBranch:true});
  };
  await approveFeature();
  const featureBranch=git('branch','--show-current');
  assert.match(featureBranch,/^feature\/rift-fixture-plan-[a-f0-9]{12}$/);
  assert.equal(git('rev-parse','HEAD'),originalHead);
  assert.equal(git('ls-files','--stage'),originalIndex);
  assert.equal(await readFile(join(f.root,'work.txt'),'utf8'),'working changes\n');
  await service.start();
  const first=await wait(service);
  assert.equal(first.runState,'completed',first.message);
  assert.deepEqual(first.tasks[0].completion,{summary:'Implemented task a.',reworked:false});
  const old=await service.readRevision(first.reviews[0].id);
  assert.equal(old.summary.branch,featureBranch);
  const saved=await service.review({revisionId:old.revision.id,decision:'changesrequested',comment:'An older request from the preview.'});
  assert.equal(saved.runState,'completed');
  assert.equal(await readFile(join(f.root,'work.txt'),'utf8'),'B-good\n');
  const request={revisionId:old.revision.id,decision:'changesrequested',comment:location,startRework:true} as const;
  const started=await service.review(request);
  assert.equal(started.runState,'running');
  assert.equal(started.reviews.length,2);
  assert.match(started.reviews[1].title,/needs re-review/);
  const final=await wait(service);
  assert.equal(final.runState,'completed',final.message);
  assert.equal(final.reviews.length,4);
  assert.equal(final.reviews[2].previousRevisionId,first.reviews[0].id);
  assert.equal(final.reviews[3].previousRevisionId,first.reviews[1].id);
  const reworked=await service.readRevision(final.reviews[2].id);
  assert.equal(reworked.summary.branch,featureBranch);
  assert.equal(git('branch','--show-current'),featureBranch);
  assert.deepEqual(final.tasks[0].completion,{summary:'Added the review marker.',reworked:true});
  assert.equal(reworked.summary.implementationSummary,'Added the review marker.');
  assert.equal(final.reviews[0].implementationSummary,'Implemented task a.');
  assert.equal((await service.readArtifact(reworked.changes[0].afterSourceId!)).content,'A-good\n'+location);
  assert.equal(await readFile(join(f.root,'work.txt'),'utf8'),'B-good\n');
  assert.equal((await service.readArtifact(old.changes[0].afterSourceId!)).content,'A-good\n');
  assert.deepEqual((await service.readRevision(old.revision.id)).revision,old.revision);
  await assert.rejects(service.review(request),/latest task revision/);
  assert.equal((await service.load()).runState,'completed');
  await service.disposeAsync();
  service=await createFactoryService(f.options);
  assert.deepEqual((await service.load()).tasks[0].completion,final.tasks[0].completion);
  assert.equal((await service.readRevision(old.revision.id)).summary.implementationSummary,'Implemented task a.');
  await approveFeature();
  assert.notEqual(git('branch','--show-current'),featureBranch);
  assert.equal(git('rev-parse',originalBranch),originalHead);
 }finally{await service.disposeAsync();await f.cleanup();}
});

test('real Git + native fixture implements, fails check, repairs, verifies and queues TWO immutable reviews without humans; restart preserves task A',async()=>{const f=await fixture();let service:FactoryService|undefined;try{service=await createFactoryService(f.options);assert.equal((await service.load()).draftRevision,0);await approved(service,f.draft);assert.equal(await readFile(join(f.root,'work.txt'),'utf8'),'dirty baseline\n');assert.equal((await service.start()).runState,'running');const final=await wait(service);assert.equal(final.runState,'completed',final.message);assert.equal(final.reviews.length,2);assert.deepEqual(final.tasks.map(t=>t.status),['readyforreview','readyforreview']);assert.equal(final.tasks[0].attempts,2);const a=await service.readRevision(final.reviews[0].id);assert.equal(a.receipts.length,1);assert.equal(a.receipts[0].process.reason,'success');assert.equal(a.changes[0].path,'work.txt');const patch=a.patches?.find(p=>p.record.id===a.changes[0].patchArtifactId);assert.match(patch?.content??'',/-dirty baseline\n\+A-good/);assert.match((await service.readArtifact(a.changes[0].beforeSourceId!)).content,/dirty baseline/);assert.equal((await service.readArtifact(a.changes[0].afterSourceId!)).content,'A-good\n');assert.equal(await readFile(join(f.root,'work.txt'),'utf8'),'B-good\n');const savedA=JSON.stringify(a);await service.review({revisionId:a.revision.id,decision:'accepted',comment:'fixture review'});await service.disposeAsync();service=await createFactoryService(f.options);const restored=await service.readRevision(a.revision.id);assert.equal(JSON.stringify({...restored,summary:{...restored.summary,decision:'unreviewed'}}),savedA);assert.equal((await service.load()).reviews[0].decision,'accepted');assert.equal((await service.load()).draft.tasks[0].description,'Implement a');}finally{await service?.disposeAsync();await f.cleanup();}});
// Injection labels uncertainty only after an actual harmless native verifier settles; no PID kill failure is claimed.
import {BoundedProcessRunner} from '../src/main/factory/process';
for(const mode of ['ordinary','cancelled','obsolete'] as const)test(`injected verifier cleanup-failed receipt is sticky across ${mode} fencing and retains root`,async()=>{
 const f=await fixture();let current=true;f.options.isCurrent=()=>current;const service=await createFactoryService(f.options);const original=BoundedProcessRunner.prototype.run;let injected=false;
 try{await approved(service,f.draft);BoundedProcessRunner.prototype.run=async function(command,options){const receipt=await original.call(this,command,options);if(command.commandId==='check'){injected=true;if(mode==='cancelled')void service.stop();if(mode==='obsolete')current=false;return {...receipt,reason:'cleanup-failed',cleanup:'failed'};}return receipt;};await service.start();
 const deadline=Date.now()+5000;while(!injected){if(Date.now()>deadline)throw new Error('No verifier injection');await new Promise(r=>setTimeout(r,10));}
 if(mode!=='obsolete'){const final=await wait(service);assert.equal(final.runState,'blocked',final.message);assert.equal(final.cleanupUnconfirmed,true);assert.match(final.message,/cleanup.*“check”.*manual recovery/i);assert.equal(final.tasks[0].message,final.message);assert.equal(final.tasks[0].attempts,1);assert.equal(final.tasks[1].attempts,0);assert.equal(final.reviews.length,0);assert.equal((await service.stop()).runState,'blocked');await assert.rejects(service.saveDraft(f.draft),/cleanup.*manual recovery/i);}
 await assert.rejects(service.disposeAsync(),/cleanup.*manual recovery/i);current=true;await assert.rejects(createFactoryService(f.options),/writer/);
 }finally{BoundedProcessRunner.prototype.run=original;await service.disposeAsync().catch(()=>{});await f.cleanup();}
});
for(const phase of ['implementation','planning','probe','command','ref'] as const)test(`native Git fence blocks ${phase} metadata mutation without rollback`,async()=>{
 const planning=phase==='planning'||phase==='ref';const f=await fixture(`process.stdin.resume();process.stdin.on('end',()=>{${phase==='implementation'?"require('node:fs').writeFileSync('work.txt','A-good\\n');":''}${phase==='implementation'||phase==='planning'?"require('node:child_process').execFileSync('git',['add','work.txt']);":''}${phase==='ref'?"require('node:child_process').execFileSync('git',['symbolic-ref','HEAD','refs/heads/fixture-other']);":''}console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,session_id:'metadata-fixture',result:JSON.stringify(${planning?"{requirements:'MUST NOT APPLY'}":"{summary:'fixture'}"})}));});`);
 if(phase==='probe')f.options.providerDiscovery!.detectVersion=async()=>{execFileSync('git',['add','work.txt'],{cwd:f.root});return '2.1.259';};
 if(phase==='command')f.draft.commands[0].args=['-e',`require('node:child_process').execFileSync('git',['add','work.txt']);`];
 const service=await createFactoryService(f.options);try{await service.saveDraft(f.draft);let final:FactoryWorkspaceView;if(planning)final=await service.generate({stage:'requirements',instruction:'Read only',provider:'claude',consents:[...consent]});else{const v=await service.approve({draftRevision:1,provider:'claude',consents:[...consent],maxTaskAttempts:3,maxRunMs:20000});if(phase==='probe')final=v;else{await service.start();final=await wait(service);}}
 assert.equal(final.runState,'blocked',final.message);assert.match(final.message,/Git.*(metadata|HEAD|index).*reconcil/i);assert.equal(final.reviews.length,0);assert.equal(final.tasks[0]?.attempts??0,planning||phase==='probe'?0:1);assert.equal(final.draft.requirements,f.draft.requirements);if(phase==='probe')assert.equal(final.approval,null);
 if(phase==='ref')assert.equal(execFileSync('git',['symbolic-ref','HEAD'],{cwd:f.root,encoding:'utf8'}).trim(),'refs/heads/fixture-other');else assert.equal(execFileSync('git',['diff','--cached','--name-only'],{cwd:f.root,encoding:'utf8'}).trim(),'work.txt');
 }finally{await service.disposeAsync();await f.cleanup();}
});
test('approved native Git fence persists across restart and refuses changed index',async()=>{const f=await fixture();let service=await createFactoryService(f.options);try{await approved(service,f.draft);await service.disposeAsync();execFileSync('git',['add','work.txt'],{cwd:f.root});service=await createFactoryService(f.options);await assert.rejects(service.start(),/Git.*reconcil/i);assert.equal((await service.load()).reviews.length,0);assert.equal(execFileSync('git',['diff','--cached','--name-only'],{cwd:f.root,encoding:'utf8'}).trim(),'work.txt');}finally{await service.disposeAsync();await f.cleanup();}});
for(const action of ['planning','approval','start'] as const)test(`actual consented Node --version staging blocks ${action} before candidate publication`,async()=>{
 const f=await fixture();const cli=join(f.dir,'provider-fixture.cjs');const trigger=join(f.dir,'stage-on-version');await writeFile(cli,`if(process.argv.includes('--version')){if(require('node:fs').existsSync(${JSON.stringify(trigger)}))require('node:child_process').execFileSync('git',['add','work.txt']);console.log('2.1.259');}else{process.stdin.resume();process.stdin.on('end',()=>console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,session_id:'version-fixture',result:JSON.stringify({requirements:'Not applied',summary:'fixture'})})));}`);delete f.options.providerDiscovery!.detectVersion;const service=await createFactoryService(f.options);
 try{await service.saveDraft(f.draft);if(action==='start')await service.approve({draftRevision:1,provider:'claude',consents:[...consent],maxTaskAttempts:3,maxRunMs:20000});await writeFile(trigger,'fixture');const final=action==='planning'?await service.generate({stage:'requirements',instruction:'Read only',provider:'claude',consents:[...consent]}):action==='approval'?await service.approve({draftRevision:1,provider:'claude',consents:[...consent],maxTaskAttempts:3,maxRunMs:20000}):(await service.start(),await wait(service));assert.equal(final.runState,'blocked',final.message);assert.match(final.message,/Git.*reconcil/i);assert.equal(final.reviews.length,0);assert.equal(final.draft.requirements,f.draft.requirements);assert.equal(final.tasks[0]?.attempts??0,0);assert.equal(execFileSync('git',['diff','--cached','--name-only'],{cwd:f.root,encoding:'utf8'}).trim(),'work.txt');assert.equal(await readFile(join(f.root,'work.txt'),'utf8'),'dirty baseline\n');
 }finally{await service.disposeAsync();await f.cleanup();}
});
test('explicit draft reconciliation captures a fresh Git baseline without discarding earlier queued evidence',async()=>{const f=await fixture();const service=await createFactoryService(f.options);try{f.draft.tasks=f.draft.tasks.slice(0,1);await approved(service,f.draft);await service.start();const first=await wait(service);const old=await service.readRevision(first.reviews[0].id);execFileSync('git',['add','work.txt'],{cwd:f.root});const next=await service.saveDraft({...f.draft,title:'Explicit reconciled baseline'});assert.equal(next.approval,null);await service.approve({draftRevision:next.draftRevision,provider:'claude',consents:[...consent],maxTaskAttempts:3,maxRunMs:20000});await service.start();assert.equal((await wait(service)).runState,'completed');assert.deepEqual((await service.readRevision(old.revision.id)).revision,old.revision);assert.equal(execFileSync('git',['diff','--cached','--name-only'],{cwd:f.root,encoding:'utf8'}).trim(),'work.txt');}finally{await service.disposeAsync();await f.cleanup();}});
test('Stop cannot hide a real provider index mutation behind successful Stopped state',async()=>{const f=await fixture(`process.stdin.resume();process.stdin.on('end',()=>{require('node:child_process').execFileSync('git',['add','work.txt']);require('node:fs').writeFileSync('started','staged');setInterval(()=>{},1000);});`);const service=await createFactoryService(f.options);try{await approved(service,f.draft);await service.start();const deadline=Date.now()+5000;for(;;){try{await stat(join(f.root,'started'));break;}catch{}if(Date.now()>deadline)throw new Error('Provider did not stage');await new Promise(r=>setTimeout(r,10));}const final=await service.stop();assert.equal(final.runState,'blocked',final.message);assert.match(final.message,/Git.*reconcil/i);assert.equal(final.reviews.length,0);assert.equal(final.tasks[1].attempts,0);assert.equal(execFileSync('git',['diff','--cached','--name-only'],{cwd:f.root,encoding:'utf8'}).trim(),'work.txt');}finally{await service.disposeAsync();await f.cleanup();}});
// Fault injection follows actual harmless child settlement; this does not simulate a real kill failure.
for(const phase of ['execution','cancelled','obsolete','planning','version','help'] as const)test(`provider cleanup uncertainty is root-wide after ${phase}`,async()=>{
 const f=await fixture();let current=true;f.options.isCurrent=()=>current;const original=BoundedProcessRunner.prototype.run;let faults=0;let stopping:Promise<FactoryWorkspaceView>|undefined;
 if(phase==='version'||phase==='help'){delete f.options.providerDiscovery!.detectVersion;await writeFile(join(f.dir,'provider-fixture.cjs'),`const a=process.argv.slice(2);if(a.includes('--version'))console.log('2.1.259');else if(a.includes('--help'))console.log('--ask-for-approval on-request');else{process.stdin.resume();process.stdin.on('end',()=>{});}`);}
 const service=await createFactoryService(f.options);
 try{const saved=await service.saveDraft(f.draft);if(['execution','cancelled','obsolete'].includes(phase))await service.approve({draftRevision:saved.draftRevision,provider:'claude',consents:[...consent],maxTaskAttempts:3,maxRunMs:20000});
 BoundedProcessRunner.prototype.run=async function(command,options){const receipt=await original.call(this,command,options);const target=command.commandId==='factory-provider'&&(phase==='version'?command.args.includes('--version'):phase==='help'?command.args.includes('--help'):true);if(target){faults++;if(phase==='cancelled')stopping=service.stop();if(phase==='obsolete')current=false;return {...receipt,reason:'cleanup-failed',cleanup:'failed'};}return receipt;};
 if(phase==='planning')await service.generate({provider:'claude',consents:[...consent],stage:'requirements',instruction:'Read only'});
 else if(phase==='version'||phase==='help')await service.approve({draftRevision:saved.draftRevision,provider:phase==='help'?'codex':'claude',consents:phase==='help'?['provider-execution','provider-config-execution','workspace-write']:[...consent],maxTaskAttempts:3,maxRunMs:20000});
 else{await service.start();const deadline=Date.now()+5000;while(!faults){if(Date.now()>deadline)throw new Error('Provider injection not reached');await new Promise(r=>setTimeout(r,10));}if(phase!=='obsolete')await wait(service);}
 assert.equal(faults,1,'no further provider/check launch after uncertain cleanup');
 if(phase!=='obsolete'){const final=await service.load();assert.equal(final.runState,'blocked');assert.match(final.message,/Provider.*cleanup.*manual recovery/i);assert.equal(final.reviews.length,0);assert.equal(final.tasks[1]?.attempts??0,0);if(stopping)assert.equal((await stopping).runState,'blocked');
 await assert.rejects(service.saveDraft({...f.draft,title:'MUST NOT CREATE NEW PLAN'}),/cleanup.*manual recovery/i);
 await assert.rejects(service.generate({provider:'claude',consents:[...consent],stage:'requirements',instruction:'Blocked'}),/cleanup.*manual recovery/i);
 await assert.rejects(service.approve({draftRevision:saved.draftRevision,provider:'claude',consents:[...consent],maxTaskAttempts:3,maxRunMs:20000}),/cleanup.*manual recovery/i);
 await assert.rejects(service.start(),/cleanup.*manual recovery/i);await assert.rejects(service.rework('revision-11111111-1111-1111-1111-111111111111'),/cleanup.*manual recovery/i);}
 await assert.rejects(service.disposeAsync(),/cleanup.*manual recovery/i);current=true;await assert.rejects(createFactoryService(f.options),/writer/);
 }finally{BoundedProcessRunner.prototype.run=original;await service.disposeAsync().catch(()=>{});await f.cleanup();}
});
test('planning shows provider activity and re-reads only selected sources after reopening',async()=>{
 const f=await fixture();
 const release=join(f.dir,'release-planning');
 await writeFile(join(f.dir,'provider-fixture.cjs'),`
  const fs=require('node:fs');
  let prompt='';
  process.stdin.on('data',chunk=>{prompt+=chunk;});
  process.stdin.on('end',()=>{
   const context=JSON.parse(prompt.slice(prompt.indexOf('\\n{"acceptedRequirements"')+1));
   const sources=context.taskSpec.providedSources;
   console.log(JSON.stringify({type:'system',subtype:'init',session_id:'planning-context-fixture'}));
   const timer=setInterval(()=>{
    if(!fs.existsSync(${JSON.stringify(release)}))return;
    clearInterval(timer);
    console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,session_id:'planning-context-fixture',result:JSON.stringify({requirements:JSON.stringify(sources)})}));
   },10);
  });
 `);
 const folder=join(f.dir,'selected-notes'),unselected=join(f.dir,'unselected-notes');
 await mkdir(folder);await mkdir(unselected);
 await writeFile(join(folder,'requirements.md'),'Initial source');
 await writeFile(join(unselected,'requirements.md'),'Unselected source');
 let selected=unselected;
 f.options.chooseContextFolder=async()=>selected;
 let service=await createFactoryService(f.options);
 try{
  await service.chooseContextFolder!();
  selected=folder;
  const reference=await service.chooseContextFolder!();
  assert.ok(reference);
  await service.saveDraft({...f.draft,sources:[reference,{kind:'link',url:'https://example.com/brief'}]});
  const request={stage:'requirements',instruction:'Read selected sources',provider:'claude'} as const;
  const initial=service.generate({...request,consents:[...consent]});
  const deadline=Date.now()+5000;
  for(;;){
   const progress=await service.planningProgress!();
   if(progress?.stage==='drafting'&&progress.lastOutputAt!==null)break;
   if(Date.now()>deadline)assert.fail('expected provider activity before generation completes');
   await new Promise(resolve=>setTimeout(resolve,10));
  }
  await writeFile(release,'');
  const result=await initial;
  assert.equal(await service.planningProgress!(),null);
  assert.equal(result.runState,'idle',result.message);
  assert.match(result.draft.requirements,/Initial source/);
  assert.match(result.draft.requirements,/https:\/\/example\.com\/brief/);
  assert.doesNotMatch(result.draft.requirements,/Unselected source/);
  await service.disposeAsync();
  await writeFile(join(folder,'requirements.md'),'Revised source');
  service=await createFactoryService(f.options);
  await service.saveDraft({...f.draft,sources:[reference]});
  const regenerated=await service.generate({...request,consents:[...consent]});
  assert.equal(regenerated.runState,'idle',regenerated.message);
  assert.match(regenerated.draft.requirements,/Revised source/);
  assert.doesNotMatch(regenerated.draft.requirements,/Initial source|example\.com|Unselected source/);
 }finally{await service.disposeAsync();await f.cleanup();}
});

async function runtimeFile(f:Awaited<ReturnType<typeof fixture>>,service:FactoryService){const id=(await service.load()).workspaceId;const index=JSON.parse(await readFile(join(f.options.userData,'factory-v1',id,'plans.json'),'utf8'));return join(f.options.userData,'factory-plans',id,index.active,'factory-v1',id,'runtime.json');}
async function waitPid(file:string){const deadline=Date.now()+5000;for(;;){try{const pid=Number(await readFile(file,'utf8'));if(pid)return pid;}catch{}if(Date.now()>deadline)throw new Error('Native marker not observed');await new Promise(r=>setTimeout(r,10));}}
for(const mode of ['stop','obsolete'] as const)test(`post-settlement verifier Git fence survives ${mode} without rollback or obsolete writes`,async()=>{
 const f=await fixture();let current=true;f.options.isCurrent=()=>current;const marker=join(f.dir,'stage-verifier.pid');f.draft.commands[0].args=['-e',`require('node:child_process').execFileSync('git',['add','work.txt']);require('node:fs').writeFileSync(${JSON.stringify(marker)},String(process.pid));setInterval(()=>{},1000);`];const service=await createFactoryService(f.options);
 try{await approved(service,f.draft);const runtime=await runtimeFile(f,service);await service.start();const pid=await waitPid(marker);const before=await readFile(runtime);
 if(mode==='stop'){const final=await service.stop();assert.equal(final.runState,'blocked',final.message);assert.match(final.message,/Git.*reconcil/i);assert.equal(final.tasks[0].attempts,1);assert.equal(final.tasks[1].attempts,0);assert.equal(final.reviews.length,0);assert.equal(final.artifacts.filter(a=>a.kind==='receipt').length,0);await assert.rejects(service.start(),/reconcil/);const reconciled=await service.saveDraft({...f.draft,title:'Explicit post-Stop reconciliation'});assert.equal(reconciled.approval,null,'Git-only failure does not poison future approved plans');}
 else{current=false;await service.disposeAsync();assert.deepEqual(await readFile(runtime),before,'obsolete settlement observation must not save old runtime');await assert.rejects(service.load(),/obsolete|disposed/);current=true;const replacement=await createFactoryService(f.options);try{assert.equal((await replacement.load()).reviews.length,0);await assert.rejects(replacement.start(),/reconcil/);}finally{await replacement.disposeAsync();}}
 assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});assert.equal(execFileSync('git',['diff','--cached','--name-only'],{cwd:f.root,encoding:'utf8'}).trim(),'work.txt');
 }finally{await service.disposeAsync();await f.cleanup();}
});
for(const phase of ['version-stop','help-stage','injected-version-throw','version-obsolete'] as const)test(`provider exceptional probe settlement still observes native Git: ${phase}`,async()=>{
 const f=await fixture();let current=true;f.options.isCurrent=()=>current;const marker=join(f.dir,'probe.pid');const calls=join(f.dir,'probe-calls.jsonl');const cli=join(f.dir,'provider-fixture.cjs');delete f.options.providerDiscovery!.detectVersion;
 await writeFile(cli,`const a=process.argv.slice(2);require('node:fs').appendFileSync(${JSON.stringify(calls)},JSON.stringify(a)+'\\n');if(a.includes('--version')&&${JSON.stringify(phase)}==='help-stage')console.log('0.99.0');else{require('node:child_process').execFileSync('git',['add','work.txt']);require('node:fs').writeFileSync(${JSON.stringify(marker)},String(process.pid));${phase==='version-stop'||phase==='version-obsolete'?"setInterval(()=>{},1000);":"process.exitCode=1;"}}`);
 if(phase==='injected-version-throw')f.options.providerDiscovery!.detectVersion=async()=>{execFileSync(process.execPath,[cli],{cwd:f.root});throw new Error('Unreachable fixture failure');};
 const service=await createFactoryService(f.options);try{await service.saveDraft(f.draft);const runtime=await runtimeFile(f,service);const request=service.generate({provider:phase==='help-stage'?'codex':'claude',consents:phase==='help-stage'?['provider-execution','provider-config-execution','workspace-write']:[...consent],stage:'requirements',instruction:'No mutation'});const settled=request.then(value=>({value,error:null}),error=>({value:null,error}));await waitPid(marker);const before=await readFile(runtime);
 if(phase==='version-obsolete'){current=false;await service.disposeAsync();assert.ok((await settled).error);assert.deepEqual(await readFile(runtime),before,'obsolete probe observer is read-only');}
 else{const stopped=phase==='version-stop'?service.stop():null;const result=await settled;if(result.error)throw result.error;assert.equal(result.value!.runState,'blocked');assert.match(result.value!.message,/Git.*reconcil/i);assert.equal(result.value!.draft.requirements,f.draft.requirements);assert.equal(result.value!.approval,null);assert.equal(result.value!.reviews.length,0);if(phase==='help-stage'){const rows=(await readFile(calls,'utf8')).trim().split('\n').map(row=>JSON.parse(row));assert.equal(rows.length,2,'Git failure after root help forbids a second help child');assert.deepEqual(rows,[['--version'],['--help']]);}if(stopped)assert.equal((await stopped).runState,'blocked');}
 assert.equal(execFileSync('git',['diff','--cached','--name-only'],{cwd:f.root,encoding:'utf8'}).trim(),'work.txt');
 }finally{await service.disposeAsync();await f.cleanup();}
});

test('failed draft save retains the last persisted revision and allows retry',async()=>{
 const f=await fixture(),service=await createFactoryService(f.options);
 try{
  const saved=await service.saveDraft(f.draft);
  const lock=join(dirname(await runtimeFile(f,service)),'write.lock');
  await writeFile(lock,'another writer',{flag:'wx'});
  const edit={...f.draft,title:'Updated title'};
  await assert.rejects(service.saveDraft(edit),/busy/);
  const current=await service.load();
  assert.equal(current.draftRevision,saved.draftRevision);
  assert.equal(current.draft.title,saved.draft.title);
  assert.equal(await readFile(lock,'utf8'),'another writer');
  await rm(lock);
  assert.equal((await service.saveDraft(edit)).draftRevision,saved.draftRevision+1);
 }finally{await service.disposeAsync();await f.cleanup();}
});

test('feature approval leaves checkout unchanged when provider preflight fails',async()=>{
 const f=await fixture();
 f.options.providerDiscovery={locate:async()=>null};
 const service=await createFactoryService(f.options);
 try{
  const git=(...args:string[])=>execFileSync('git',args,{cwd:f.root,encoding:'utf8'}).trim();
  git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--allow-empty','-m','Initial');
  const before=git('branch','--list');
  const saved=await service.saveDraft(f.draft);
  const result=await service.approve({draftRevision:saved.draftRevision,provider:'claude',consents:[...consent],maxTaskAttempts:2,maxRunMs:20000,createFeatureBranch:true});
  assert.equal(result.runState,'blocked');
  assert.equal(result.approval,null);
  assert.equal(git('branch','--list'),before);
 }finally{await service.disposeAsync();await f.cleanup();}
});
