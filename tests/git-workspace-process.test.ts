import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,chmod,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {runGit} from '../src/main/git-workspace/process';
const scratch=process.env.TMPDIR!;
function git(root:string,...args:string[]){return execFileSync('git',args,{cwd:root,encoding:'utf8',env:{...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}}).trim();}
async function fixture(body:string){const root=await mkdtemp(join(scratch,'rift-git-process-'));git(root,'init','-b','main');git(root,'config','user.name','Fixture');git(root,'config','user.email','fixture@example.invalid');await writeFile(join(root,'a'),'initial');git(root,'add','a');git(root,'commit','-m','initial');await writeFile(join(root,'a'),'changed');const hook=join(root,'.git/hooks/pre-commit');await writeFile(hook,body.replaceAll('__ROOT__',root));await chmod(hook,0o700);return root;}
async function alive(pid:number){try{return !/State:\s+Z/.test(await readFile(`/proc/${pid}/status`,'utf8'));}catch{return false;}}
test('foreign index lock is classified without exposing its path or removing it',async()=>{
 const root=await fixture('#!/bin/sh\nexit 0\n');try{
  const lock=join(root,'.git/index.lock');await writeFile(lock,'foreign lock');
  await assert.rejects(runGit(root,['commit','--only','-m','locked','--','a']),(e:any)=>{
   assert.equal(e.code,'failed');assert.match(e.message,/lock file already exists/);assert.match(e.message,/Do not delete/);assert.doesNotMatch(e.message,/rift-git-process-/);return true;
  });assert.equal(await readFile(lock,'utf8'),'foreign lock');
 }finally{await rm(root,{recursive:true,force:true});}
});
test('unclassified hook stderr never exposes credentials, control characters or arbitrary output',async()=>{
 const root=await fixture('#!/bin/sh\nprintf "https://user:private-token@example.invalid/repo?secret=yes\\\\n\\\\033[31mprivate-hook-output\\\\n" >&2\nexit 1\n');try{
  await assert.rejects(runGit(root,['commit','--only','-m','reject','--','a']),(e:any)=>{
   assert.equal(e.code,'failed');assert.match(e.message,/Inspect Git in your CLI/);assert.doesNotMatch(e.message,/user|private|secret|example|\u001b/);assert.ok(e.message.length<512);return true;
  });
 }finally{await rm(root,{recursive:true,force:true});}
});
test('deadline terminates owned Git hook and its child without hanging on inherited pipes',async()=>{const root=await fixture('#!/bin/sh\necho $$ > __ROOT__/hook-pid\nsleep 30 &\necho $! > __ROOT__/child-pid\nwait\n');try{const before=git(root,'rev-parse','HEAD');await assert.rejects(runGit(root,['commit','--only','-m','timeout','--','a'],undefined,700),(e:any)=>e.code==='timeout');await new Promise(r=>setTimeout(r,100));for(const name of ['hook-pid','child-pid'])assert.equal(await alive(Number(await readFile(join(root,name),'utf8'))),false);assert.equal(git(root,'rev-parse','HEAD'),before);}finally{await rm(root,{recursive:true,force:true});}});
test('combined stdout and stderr budget terminates a real hook with bounded failure',async()=>{const root=await fixture('#!/bin/sh\ndd if=/dev/zero bs=1048576 count=6 2>/dev/null\nsleep 30\n');try{await assert.rejects(runGit(root,['commit','--only','-m','overflow','--','a']),(e:any)=>e.code==='unsupported');}finally{await rm(root,{recursive:true,force:true});}});
