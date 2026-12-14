import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createGitWorkspaceService} from '../src/main/git-workspace/service';
const git=(root:string,...args:string[])=>execFileSync('git',args,{cwd:root,encoding:'utf8',env:{...process.env,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1',GIT_TERMINAL_PROMPT:'0'}}).trim();
async function fixture(){const root=await mkdtemp(join(process.env.TMPDIR!,'git-canonical-'));git(root,'init','-b','main');git(root,'config','user.name','Fixture');git(root,'config','user.email','fixture@example.invalid');git(root,'config','commit.gpgsign','false');await writeFile(join(root,'a'),'base');git(root,'add','a');git(root,'commit','-m','base');git(root,'branch','topic');git(root,'branch','heads/topic');git(root,'tag','topic');return root;}
const service=(root:string)=>createGitWorkspaceService({getBinding:()=>({key:root,epoch:'intent',root}),busyReason:()=>null,onChanged:async()=>{}});
async function load(api:ReturnType<typeof service>){const r=await api.load({requestId:'load'});assert.ok(r.ok,JSON.stringify(r));return r.value;}
test('canonical inventory checks out topic and literal heads/topic distinctly despite tag topic',async()=>{
 const root=await fixture();try{const api=service(root);let s=await load(api);assert.deepEqual(s.branches.map(b=>b.name).sort(),['heads/topic','main','topic']);const ids=new Map(s.branches.map(b=>[b.name,b.id]));assert.notEqual(ids.get('topic'),ids.get('heads/topic'));
 for(const name of ['topic','heads/topic','main']){const r=await api.execute({requestId:'checkout',scope:s.scope,stateToken:s.stateToken,action:{kind:'checkout',branchId:ids.get(name)!}});assert.ok(r.ok,JSON.stringify(r));assert.equal(git(root,'symbolic-ref','HEAD'),'refs/heads/'+name);assert.equal(r.value.state.branch,name);assert.equal(r.value.state.branches.find(b=>b.current)?.name,name);s=await load(api);assert.equal(s.branches.find(b=>b.name===name)?.id,ids.get(name));}
 }finally{await rm(root,{recursive:true,force:true});}
});
test('canonical topic fast-forward merge is not confused with tag or heads/topic',async()=>{
 const root=await fixture();try{git(root,'switch','topic');await writeFile(join(root,'a'),'topic advanced');git(root,'commit','-am','topic');const tip=git(root,'rev-parse','HEAD');git(root,'switch','main');git(root,'merge-base','--is-ancestor','HEAD','refs/heads/topic');const api=service(root),s=await load(api);const r=await api.execute({requestId:'merge',scope:s.scope,stateToken:s.stateToken,action:{kind:'merge',branchId:s.branches.find(b=>b.name==='topic')!.id}});assert.ok(r.ok,JSON.stringify(r));assert.equal(git(root,'rev-parse','HEAD'),tip);assert.equal(git(root,'symbolic-ref','HEAD'),'refs/heads/main');assert.notEqual(git(root,'rev-parse','refs/heads/heads/topic'),tip);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('current canonical topic pushes only its existing upstream despite tag and heads/topic',async()=>{
 const root=await fixture(),bare=await mkdtemp(join(process.env.TMPDIR!,'git-canonical-bare-'));try{git(bare,'init','--bare','-b','main');git(root,'remote','add','origin',bare);git(root,'push','-u','origin','refs/heads/topic:refs/heads/topic');git(root,'switch','topic');await writeFile(join(root,'a'),'push advanced');git(root,'commit','-am','topic push');const api=service(root),s=await load(api);assert.equal(s.branch,'topic');const r=await api.execute({requestId:'push',scope:s.scope,stateToken:s.stateToken,action:{kind:'push'}});assert.ok(r.ok,JSON.stringify(r));assert.equal(git(bare,'rev-parse','refs/heads/topic'),git(root,'rev-parse','HEAD'));assert.equal(git(bare,'for-each-ref','--format=%(refname)'), 'refs/heads/topic');
 }finally{await rm(root,{recursive:true,force:true});await rm(bare,{recursive:true,force:true});}
});
for(const kind of ['checkout','merge'] as const)test(`branch/tag topic collision ${kind} uses canonical native selection`,async()=>{
 const root=await fixture();try{git(root,'branch','-D','heads/topic');git(root,'switch','topic');await writeFile(join(root,'a'),'advanced topic');git(root,'commit','-am','advanced topic');const tip=git(root,'rev-parse','HEAD');git(root,'switch','main');git(root,'merge-base','--is-ancestor','HEAD','refs/heads/topic');const api=service(root),s=await load(api);const target=s.branches.find(b=>!b.current)!;const r=await api.execute({requestId:kind,scope:s.scope,stateToken:s.stateToken,action:{kind,branchId:target.id}});assert.ok(r.ok,JSON.stringify(r));assert.equal(git(root,'symbolic-ref','HEAD'),kind==='checkout'?'refs/heads/topic':'refs/heads/main');assert.equal(git(root,'rev-parse','HEAD'),tip);
 }finally{await rm(root,{recursive:true,force:true});}
});
