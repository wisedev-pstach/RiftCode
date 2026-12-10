import {test} from 'node:test';
import assert from 'node:assert/strict';
import {writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {TerminalService} from '../src/main/terminal-service';
import {nativeMainFixture} from './fixtures/git-main-native';

async function liveFixture(){
 const f=await nativeMainFixture();
 const command=join(f.base,'harmless-agent');
 await writeFile(command,'#!/usr/bin/env node\nprocess.stdin.setRawMode(true);console.log("READY PID="+process.pid);process.stdin.on("data",d=>console.log("UNEXPECTED_INPUT="+d.toString("hex")));\n',{mode:0o755});
 const agent=new TerminalService(async()=>command),review=new TerminalService(async()=>command);
 try{
  const sessions=[await agent.start(f.root,'claude','edit',80,24),await review.start(f.root,'claude','review',80,24)];
  const terminals=[agent,review];
  for(let n=0;n<200&&!terminals.every((t,i)=>t.read(sessions[i].id,0).data.includes('READY PID='));n++)await new Promise(r=>setTimeout(r,10));
  const pids=terminals.map((t,i)=>Number(t.read(sessions[i].id,0).data.match(/READY PID=(\d+)/)?.[1]));
  assert.ok(pids.every(Number.isInteger));
  f.state.terminals={terminal:agent,review};
  let forbidden=0;
  for(const terminal of terminals)for(const method of ['input','submit','submitReview','sendTracked','reset','start']as const)(terminal as any)[method]=()=>{forbidden++;throw Error('Git must not control retained PTYs');};
  const unchanged=()=>{for(const [i,t]of terminals.entries()){const r=t.read(null,0);assert.equal(r.state?.id,sessions[i].id);assert.equal(r.state?.status,'running');assert.equal(Number(r.data.match(/READY PID=(\d+)/)?.[1]),pids[i]);assert.doesNotMatch(r.data,/UNEXPECTED_INPUT/);process.kill(pids[i],0);}assert.equal(forbidden,0);};
  const load=async()=>{const r=await f.api.gitWorkspace.load({requestId:'inventory'});assert.ok(r.ok,JSON.stringify(r));return r.value;};
  const execute=async(s:any,action:any)=>f.api.gitWorkspace.execute({requestId:'mutation',scope:s.scope,stateToken:s.stateToken,action});
  return {...f,agent,review,sessions,pids,unchanged,load,execute,cleanup:async()=>{TerminalService.prototype.reset.call(agent);TerminalService.prototype.reset.call(review);await rm(f.base,{recursive:true,force:true});}};
 }catch(error){agent.reset();review.reset();await rm(f.base,{recursive:true,force:true});throw error;}
}

test('actual main/preload checkout, selected commit, push and fetch retain both live Agent/Review PTYs',async()=>{
 const f=await liveFixture();try{
  let s=await f.load();assert.equal(s.busyReason,null);
  let r=await f.execute(s,{kind:'checkout',branchId:s.branches.find((b:any)=>b.name==='topic').id});assert.ok(r.ok,JSON.stringify(r));assert.equal(f.git('symbolic-ref','HEAD'),'refs/heads/topic');f.unchanged();
  await writeFile(join(f.root,'selected.txt'),'selected while Agent runs\n');await writeFile(join(f.root,'unrelated.txt'),'unrelated staged bytes\n');f.git('add','--','unrelated.txt');const staged=f.git('show',':unrelated.txt');
  s=await f.load();r=await f.execute(s,{kind:'commit',paths:['selected.txt'],message:'Explicit selected live-session commit'});assert.ok(r.ok,JSON.stringify(r));assert.equal(f.git('show','HEAD:selected.txt'),'selected while Agent runs');assert.equal(f.git('show','HEAD:unrelated.txt'),'base unrelated');assert.equal(f.git('show',':unrelated.txt'),staged);assert.equal(f.git('diff','--cached','--name-only'),'unrelated.txt');f.unchanged();
  s=await f.load();r=await f.execute(s,{kind:'push'});assert.ok(r.ok,JSON.stringify(r));assert.equal(f.git('--git-dir='+f.remote,'rev-parse','refs/heads/topic'),f.git('rev-parse','HEAD'));
  s=await f.load();r=await f.execute(s,{kind:'fetch',remoteId:s.remotes[0].id});assert.ok(r.ok,JSON.stringify(r));assert.equal(f.git('rev-parse','refs/remotes/origin/topic'),f.git('rev-parse','HEAD'));f.unchanged();
  assert.equal(f.counters.queue,4);assert.equal(f.state.snapshot.branch,'topic');
  console.log(JSON.stringify({proof:'real PTYs + actual main/preload + disposable Git',pids:f.pids,sessionIds:f.sessions.map(s=>s.id),operations:['checkout','selected commit','push local bare','fetch local bare'],head:f.git('rev-parse','HEAD'),publicationCount:f.counters.queue,terminalInterventions:0}));
 }finally{await f.cleanup();}
});

test('concurrent Agent edit still rejects stale inventory; dirty checkout/merge and real busy reason remain',async()=>{
 const f=await liveFixture();try{
  await writeFile(join(f.root,'selected.txt'),'inventory bytes\n');const s=await f.load(),head=f.git('rev-parse','HEAD');const index=await readFile(join(f.root,'.git/index'));
  await writeFile(join(f.root,'selected.txt'),'new Agent bytes\n');let r=await f.execute(s,{kind:'commit',paths:['selected.txt'],message:'Must not overwrite Agent edit'});assert.equal(r.code,'stale');assert.equal(f.git('rev-parse','HEAD'),head);assert.deepEqual(await readFile(join(f.root,'.git/index')),index);assert.equal(await readFile(join(f.root,'selected.txt'),'utf8'),'new Agent bytes\n');
  const dirty=await f.load(),branchId=dirty.branches.find((b:any)=>b.name==='topic').id;
  for(const kind of ['checkout','merge']){r=await f.execute(dirty,{kind,branchId});assert.equal(r.code,'dirty');}
  f.state.gitTerminalStarts=1;r=await f.execute(dirty,{kind:'commit',paths:['selected.txt'],message:'Wait for start'});assert.equal(r.code,'busy');assert.match(r.message,/starting/);assert.doesNotMatch(r.message,/stop/i);f.state.gitTerminalStarts=0;
  assert.equal(f.git('rev-parse','HEAD'),head);f.unchanged();
 }finally{await f.cleanup();}
});
