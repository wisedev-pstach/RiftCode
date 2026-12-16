import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,chmod,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
const scratch=process.env.TMPDIR!;
function git(root:string,...args:string[]){return execFileSync('git',args,{cwd:root,env:{...process.env,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'},encoding:'utf8'}).trim();}
async function fixture(){const root=await mkdtemp(join(scratch,'rift-git-'));git(root,'init','-b','main');git(root,'config','user.name','Fixture');git(root,'config','user.email','fixture@example.invalid');await writeFile(join(root,'a'),'initial\n');await writeFile(join(root,'b'),'initial\n');git(root,'add','.');git(root,'commit','-m','initial');return root;}
async function service(root:string,extra:object={}){const mod=await import('../src/main/git-workspace/service');return mod.createGitWorkspaceService({getBinding:()=>({key:root,epoch:'epoch-1',root}),busyReason:()=>null,onChanged:async()=>{},...extra});}
async function load(api:any){const r=await api.load({requestId:'load'});assert.equal(r.ok,true,JSON.stringify(r));return r.value;}
async function act(api:any,state:any,action:any){return api.execute({requestId:'operation',scope:state.scope,stateToken:state.stateToken,action});}
test('checkout requires clean current state and switches existing local branch',async()=>{const root=await fixture();try{git(root,'branch','other');const api=await service(root);let s=await load(api);let r=await act(api,s,{kind:'checkout',branchId:s.branches.find((b:any)=>b.name==='other').id});assert.equal(r.ok,true,JSON.stringify(r));assert.equal(git(root,'branch','--show-current'),'other');await writeFile(join(root,'a'),'dirty');s=await load(api);r=await act(api,s,{kind:'checkout',branchId:s.branches.find((b:any)=>b.name==='main').id});assert.equal(r.code,'dirty');assert.equal(git(root,'branch','--show-current'),'other');}finally{await rm(root,{recursive:true,force:true});}});
test('Creation switches only with fresh discard confirmation and preserves ignored files and commits',async()=>{
 const root=await fixture();
 try{
  git(root,'branch','master');git(root,'switch','-c','topic');
  await writeFile(join(root,'committed'),'topic commit');git(root,'add','committed');git(root,'commit','-m','topic');
  const topic=git(root,'rev-parse','HEAD');
  await writeFile(join(root,'.git/info/exclude'),'ignored.log\n');
  await writeFile(join(root,'ignored.log'),'keep ignored');
  await writeFile(join(root,'a'),'staged');git(root,'add','a');
  await writeFile(join(root,'a'),'unstaged');await writeFile(join(root,'new'),'untracked');
  let factoryBusy=true;
  const api=await service(root,{creationBusyReason:()=>factoryBusy?'Factory is running.':null}),reviewed=await load(api);
  const action={kind:'creation-checkout-master',discardChanges:true};
  assert.equal((await act(api,reviewed,action)).code,'busy');
  factoryBusy=false;
  assert.equal((await act(api,reviewed,{...action,discardChanges:false})).code,'dirty');
  await writeFile(join(root,'new'),'edited after the prompt');
  assert.equal((await act(api,reviewed,action)).code,'stale');
  assert.equal(git(root,'branch','--show-current'),'topic');
  assert.equal(await readFile(join(root,'a'),'utf8'),'unstaged');
  const done=await act(api,await load(api),action);
  assert.ok(done.ok,JSON.stringify(done));
  assert.equal(done.value.state.branch,'master');
  assert.equal(git(root,'status','--porcelain'),'');
  assert.equal(git(root,'rev-parse','topic'),topic);
  assert.equal(await readFile(join(root,'ignored.log'),'utf8'),'keep ignored');
  await assert.rejects(readFile(join(root,'new')),{code:'ENOENT'});
 }finally{await rm(root,{recursive:true,force:true});}
});
test('Creation refuses a checkout that would overwrite an ignored file',async()=>{
 const root=await fixture();
 try{
  git(root,'branch','master');git(root,'switch','-c','topic');git(root,'rm','a');git(root,'commit','-m','remove on topic');
  await writeFile(join(root,'.git/info/exclude'),'a\n');
  await writeFile(join(root,'a'),'ignored');await writeFile(join(root,'b'),'dirty');
  const api=await service(root);
  const refused=await act(api,await load(api),{kind:'creation-checkout-master',discardChanges:true});
  assert.equal(refused.ok,false);assert.match(refused.message,/would be overwritten/);
  assert.equal(git(root,'branch','--show-current'),'topic');
  assert.equal(await readFile(join(root,'a'),'utf8'),'ignored');
  assert.equal(await readFile(join(root,'b'),'utf8'),'dirty');
 }finally{await rm(root,{recursive:true,force:true});}
});
test('linked-worktree checkout explains rejection without exposing paths or bypassing ownership',async()=>{
 const root=await fixture(),container=await mkdtemp(join(scratch,'rift-linked-')),linked=join(container,'private-linked-path');
 try{
  git(root,'branch','topic');git(root,'worktree','add',linked,'topic');
  let refreshes=0;const api=await service(root,{onChanged:async()=>{refreshes++;}}),s=await load(api);
  assert.equal(s.changes.length,0);const index=await readFile(join(root,'.git/index'));
  const r=await act(api,s,{kind:'checkout',branchId:s.branches.find((b:any)=>b.name==='topic').id});
  assert.equal(r.ok,false);assert.equal(r.code,'failed');
  assert.match(r.message,/already checked out in another worktree/);
  assert.match(r.message,/git worktree list/);assert.match(r.message,/No automatic retry or rollback/);
  assert.doesNotMatch(r.message,/private-linked-path|rift-linked-/);
  assert.equal(git(root,'symbolic-ref','HEAD'),'refs/heads/main');assert.equal(git(linked,'symbolic-ref','HEAD'),'refs/heads/topic');
  assert.deepEqual(await readFile(join(root,'.git/index')),index);assert.equal(git(root,'status','--porcelain'),'');assert.equal(refreshes,1);
 }finally{await rm(root,{recursive:true,force:true});await rm(container,{recursive:true,force:true});}
});
test('commit only selected tracked paths preserves unrelated staged bytes and refuses selected partial staging',async()=>{const root=await fixture();try{await writeFile(join(root,'a'),'selected\n');await writeFile(join(root,'b'),'unrelated staged\n');git(root,'add','b');const staged=git(root,'show',':b');const api=await service(root);let s=await load(api);const r=await act(api,s,{kind:'commit',paths:['a'],message:'selected commit'});assert.equal(r.ok,true,JSON.stringify(r));assert.equal(r.value.oid,git(root,'rev-parse','HEAD'));assert.equal(git(root,'show','HEAD:a'),'selected');assert.equal(git(root,'show','HEAD:b'),'initial');assert.equal(git(root,'show',':b'),staged);assert.equal(git(root,'diff','--cached','--name-only'),'b');await writeFile(join(root,'a'),'staged a');git(root,'add','a');await writeFile(join(root,'a'),'partial a');s=await load(api);const index=await readFile(join(root,'.git/index'));const rejected=await act(api,s,{kind:'commit',paths:['a'],message:'unsafe partial'});assert.equal(rejected.code,'unsupported');assert.deepEqual(await readFile(join(root,'.git/index')),index);assert.equal(await readFile(join(root,'a'),'utf8'),'partial a');}finally{await rm(root,{recursive:true,force:true});}});
test('fetch and upstream push use owned local bare remote, no auto upstream',async()=>{const root=await fixture(),bare=await mkdtemp(join(scratch,'rift-bare-'));try{git(bare,'init','--bare');const api=await service(root);let s=await load(api);assert.equal((await act(api,s,{kind:'push'})).code,'unsupported');git(root,'remote','add','origin',bare);git(root,'push','-u','origin','main');await writeFile(join(root,'a'),'push me');git(root,'add','a');git(root,'commit','-m','push fixture');s=await load(api);assert.match(s.upstream,/origin.*refs\/heads\/main/);let r=await act(api,s,{kind:'push'});assert.equal(r.ok,true,JSON.stringify(r));assert.equal(git(bare,'rev-parse','refs/heads/main'),git(root,'rev-parse','HEAD'));s=await load(api);r=await act(api,s,{kind:'fetch',remoteId:s.remotes[0].id});assert.equal(r.ok,true,JSON.stringify(r));assert.equal(git(root,'rev-parse','refs/remotes/origin/main'),git(bare,'rev-parse','refs/heads/main'));}finally{await rm(root,{recursive:true,force:true});await rm(bare,{recursive:true,force:true});}});
test('merge fast forwards local branch and refuses divergence without conflicts',async()=>{const root=await fixture();try{git(root,'checkout','-b','topic');await writeFile(join(root,'a'),'topic');git(root,'commit','-am','topic');const tip=git(root,'rev-parse','HEAD');git(root,'checkout','main');const api=await service(root);let s=await load(api);let r=await act(api,s,{kind:'merge',branchId:s.branches.find((b:any)=>b.name==='topic').id});assert.equal(r.ok,true,JSON.stringify(r));assert.equal(git(root,'rev-parse','HEAD'),tip);git(root,'checkout','topic');await writeFile(join(root,'a'),'divergent topic');git(root,'commit','-am','diverge topic');git(root,'checkout','main');await writeFile(join(root,'b'),'divergent main');git(root,'commit','-am','diverge main');const before=git(root,'rev-parse','HEAD');s=await load(api);r=await act(api,s,{kind:'merge',branchId:s.branches.find((b:any)=>b.name==='topic').id});assert.equal(r.code,'conflict');assert.equal(git(root,'rev-parse','HEAD'),before);assert.equal(git(root,'status','--porcelain'),'');}finally{await rm(root,{recursive:true,force:true});}});
test('load reads actual branch, bounded history and changed paths without network',async()=>{const root=await fixture();try{await writeFile(join(root,'a'),'modified\n');await writeFile(join(root,'new'),'new\n');const api=await service(root);const s=await load(api);assert.equal(s.branch,'main');assert.equal(s.head,git(root,'rev-parse','HEAD'));assert.equal(s.commits[0].subject,'initial');assert.deepEqual(s.changes.map((c:any)=>c.path),['a','new']);assert.ok(s.branches[0].id!==s.branches[0].name);}finally{await rm(root,{recursive:true,force:true});}});
test('load never executes configured clean filter even on equal-size dirty file',async()=>{const root=await fixture();try{const marker=join(root,'marker');const filter=join(root,'filter.sh');await writeFile(filter,`#!/bin/sh
printf invoked > '${marker}'
cat
`);await chmod(filter,0o700);await writeFile(join(root,'.gitattributes'),'a filter=fixture\n');git(root,'config','filter.fixture.clean',filter);await writeFile(join(root,'a'),'changed\n');const api=await service(root);await load(api);await assert.rejects(()=>readFile(marker),{code:'ENOENT'});}finally{await rm(root,{recursive:true,force:true});}});
test('state token rejects changes to HEAD, index, worktree and local config; real busy reason refuses',async()=>{const root=await fixture();try{git(root,'branch','other');let busy:string|null=null;const api=await service(root,{busyReason:()=>busy});let s=await load(api);await writeFile(join(root,'a'),'changed');assert.equal((await act(api,s,{kind:'commit',paths:['a'],message:'stale'})).code,'stale');s=await load(api);git(root,'add','a');assert.equal((await act(api,s,{kind:'commit',paths:['a'],message:'stale'})).code,'stale');s=await load(api);git(root,'commit','-m','external');assert.equal((await act(api,s,{kind:'checkout',branchId:s.branches[0].id})).code,'stale');s=await load(api);git(root,'config','branch.main.pushRemote','other');assert.equal((await act(api,s,{kind:'checkout',branchId:s.branches[0].id})).code,'stale');s=await load(api);busy='Agent or Review is starting. Wait for startup to finish.';assert.equal((await act(api,s,{kind:'checkout',branchId:s.branches[0].id})).code,'busy');}finally{await rm(root,{recursive:true,force:true});}});
test('commit literal magic filenames and failure hooks preserve unrelated index',async()=>{const root=await fixture();try{const name=':(glob)*';await writeFile(join(root,name),'base');git(root,'--literal-pathspecs','add','--',name);git(root,'commit','-m','literal fixture');await writeFile(join(root,name),'changed');await writeFile(join(root,'b'),'unrelated');git(root,'add','b');const api=await service(root);let s=await load(api);let r=await act(api,s,{kind:'commit',paths:[name],message:'literal selected'});assert.equal(r.ok,true,JSON.stringify(r));assert.equal(git(root,'diff-tree','--no-commit-id','--name-only','-r','HEAD'),name);await writeFile(join(root,'a'),'failure');const hook=join(root,'.git/hooks/pre-commit');await writeFile(hook,'#!/bin/sh\nexit 1\n');await chmod(hook,0o700);s=await load(api);const index=await readFile(join(root,'.git/index')),head=git(root,'rev-parse','HEAD');r=await act(api,s,{kind:'commit',paths:['a'],message:'hook rejects'});assert.equal(r.ok,false);assert.deepEqual(await readFile(join(root,'.git/index')),index);assert.equal(git(root,'rev-parse','HEAD'),head);}finally{await rm(root,{recursive:true,force:true});}});
test('symlink selections and root A-B-A stale epochs are refused',async()=>{const root=await fixture(),outside=await mkdtemp(join(scratch,'rift-outside-'));try{await writeFile(join(outside,'target'),'private fixture');await symlink(join(outside,'target'),join(root,'link'));git(root,'add','link');let epoch='one';const api=await service(root,{getBinding:()=>({key:root,epoch,root})});let s=await load(api);assert.equal((await act(api,s,{kind:'commit',paths:['link'],message:'link'})).code,'unsupported');s=await load(api);epoch='three-after-B';assert.equal((await act(api,s,{kind:'commit',paths:['link'],message:'stale'})).code,'stale');assert.equal(await readFile(join(outside,'target'),'utf8'),'private fixture');}finally{await rm(root,{recursive:true,force:true});await rm(outside,{recursive:true,force:true});}});
test('clean-looking repositories in unfinished merge are unsupported',async()=>{const root=await fixture();try{await writeFile(join(root,'.git/MERGE_HEAD'),git(root,'rev-parse','HEAD')+'\n');git(root,'branch','other');const api=await service(root),s=await load(api);assert.equal((await act(api,s,{kind:'checkout',branchId:s.branches.find((b:any)=>b.name==='other').id})).code,'conflict');}finally{await rm(root,{recursive:true,force:true});}});
async function waitForFile(path:string){for(let i=0;i<200;i++){try{return await readFile(path,'utf8');}catch{}await new Promise(r=>setTimeout(r,20));}throw Error('Fixture did not reach hook');}
test('in-flight root change truthfully reports stale after real commit and refreshes only once',async()=>{const root=await fixture();try{await writeFile(join(root,'a'),'changed');const marker=join(root,'started'),go=join(root,'go');const hook=join(root,'.git/hooks/pre-commit');await writeFile(hook,`#!/bin/sh\necho started > '${marker}'\ni=0; while [ ! -f '${go}' ] && [ "$i" -lt 200 ]; do sleep .02; i=$((i+1)); done\n`);await chmod(hook,0o700);let epoch='one',refreshes=0;const api=await service(root,{getBinding:()=>({key:root,root,epoch}),onChanged:async()=>{refreshes++;}});const s=await load(api),old=s.head;const pending=act(api,s,{kind:'commit',paths:['a'],message:'committed despite stale view'});await waitForFile(marker);epoch='three-after-B';await writeFile(go,'go');const r=await pending;assert.equal(r.code,'stale');assert.match(r.message,/may have completed/);assert.notEqual(git(root,'rev-parse','HEAD'),old);assert.equal(refreshes,1);}finally{await rm(root,{recursive:true,force:true});}});
test('cancel kills owned hook group, releases serial ownership, and preserves index',async()=>{const root=await fixture();try{await writeFile(join(root,'a'),'changed');const marker=join(root,'started');const hook=join(root,'.git/hooks/pre-commit');await writeFile(hook,`#!/bin/sh\necho $$ > '${marker}'\nsleep 30\n`);await chmod(hook,0o700);let refreshes=0;const api=await service(root,{onChanged:async()=>{refreshes++;}}),s=await load(api);const index=await readFile(join(root,'.git/index'));const pending=act(api,s,{kind:'commit',paths:['a'],message:'cancel fixture'});const pid=Number(await waitForFile(marker));const concurrent=await act(api,s,{kind:'push'});assert.equal(concurrent.code,'busy');const cancelled=await api.cancel({requestId:'operation'});assert.ok(cancelled.ok);assert.equal(cancelled.value,true);const r=await pending;assert.equal(r.code,'cancelled');assert.match(r.message,/may have changed/);assert.equal(git(root,'rev-parse','HEAD'),s.head);assert.deepEqual(await readFile(join(root,'.git/index')),index);assert.equal(refreshes,1);await load(api);let alive=false;try{const status=await readFile(`/proc/${pid}/status`,'utf8');alive=!/State:\s+Z/.test(status);}catch{}assert.equal(alive,false);}finally{await rm(root,{recursive:true,force:true});}});
test('successful mutation refreshes once; remote credentials never reach state',async()=>{const root=await fixture();try{git(root,'branch','other');git(root,'remote','add','credential-test','https://username:password@example.invalid/repo?secret=yes');let changed=0;const api=await service(root,{onChanged:async()=>{changed++;}}),s=await load(api);assert.doesNotMatch(JSON.stringify(s),/username|password|secret=yes/);const r=await act(api,s,{kind:'checkout',branchId:s.branches.find((b:any)=>b.name==='other').id});assert.equal(r.ok,true);assert.equal(changed,1);const {displayDestination}=await import('../src/main/git-workspace/service');assert.doesNotMatch(displayDestination('https://user:password@invalid host/path'),/password/);assert.doesNotMatch(displayDestination('https://user:password@one/repo\nhttps://user:password@two/repo'),/password/);}finally{await rm(root,{recursive:true,force:true});}});
test('status fingerprint never follows replaced parent symlink outside root',async()=>{const root=await fixture(),outside=await mkdtemp(join(scratch,'rift-outside-'));try{const {mkdir}=await import('node:fs/promises');await mkdir(join(root,'dir'));await writeFile(join(root,'dir/a'),'tracked');git(root,'add','dir/a');git(root,'commit','-m','nested fixture');await rm(join(root,'dir'),{recursive:true});await writeFile(join(outside,'a'),Buffer.alloc(17*1024*1024));await symlink(outside,join(root,'dir'));const api=await service(root);const s=await load(api);assert.ok(s.changes.length);}finally{await rm(root,{recursive:true,force:true});await rm(outside,{recursive:true,force:true});}});
test('submodule inventory is explicitly partial and writes are refused',async()=>{const root=await fixture();try{git(root,'update-index','--add','--cacheinfo',`160000,${git(root,'rev-parse','HEAD')},submodule`);git(root,'commit','-m','gitlink fixture');git(root,'branch','other');const api=await service(root),s=await load(api);assert.equal(s.partial,true);assert.equal((await act(api,s,{kind:'checkout',branchId:s.branches.find((b:any)=>b.name==='other').id})).code,'unsupported');}finally{await rm(root,{recursive:true,force:true});}});
test('native filesystem errors stay inside the closed result enum',async()=>{const root=await mkdtemp(join(scratch,'rift-missing-'));await rm(root,{recursive:true});const api=await service(root);const r=await api.load({requestId:'missing'});assert.equal(r.ok,false);assert.equal((r as any).code,'failed');});

test('Pull follows only the configured upstream and refuses dirty or divergent history',async()=>{
 const root=await fixture(),remote=await mkdtemp(join(scratch,'rift upstream '));
 try{
  const api=await service(root);
  const pull=async()=>act(api,await load(api),{kind:'pull'});
  assert.equal((await pull()).code,'unsupported');
  git(remote,'init','--bare');
  git(root,'remote','add','origin',remote);
  git(root,'push','-u','origin','main:trunk');
  git(root,'config','pull.rebase','true');
  git(root,'config','rebase.autoStash','true');
  git(root,'config','pull.ff','false');
  const advance=()=>{
   const commit=git(root,'commit-tree','HEAD^{tree}','-p','origin/trunk','-m','upstream');
   git(root,'push','origin',commit+':refs/heads/trunk');
   return commit;
  };
  const expected=advance();
  assert.match((await load(api)).pullFrom,/origin\/trunk/);
  await writeFile(join(root,'a'),'dirty');
  assert.equal((await pull()).code,'dirty');
  assert.equal(await readFile(join(root,'a'),'utf8'),'dirty');
  git(root,'restore','a');
  const result=await pull();
  assert.ok(result.ok,JSON.stringify(result));
  assert.equal(result.value.oid,expected);
  assert.match((await pull()).value.detail,/Already up to date/);
  git(root,'commit','--allow-empty','-m','local');
  const local=git(root,'rev-parse','HEAD');
  const other=git(root,'commit-tree','HEAD^{tree}','-p','origin/trunk','-m','diverged');
  git(root,'push','origin',other+':refs/heads/trunk');
  const refused=await pull();
  assert.equal(refused.ok,false);
  assert.match(refused.message,/diverged/);
  assert.equal(git(root,'rev-parse','HEAD'),local);
 }finally{await rm(root,{recursive:true,force:true});await rm(remote,{recursive:true,force:true});}
});
