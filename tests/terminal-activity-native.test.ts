import {claudeActivityHelp} from './fixtures/claude-activity-help';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {TerminalService} from '../src/main/terminal-service';
import {advanceTabActivity,emptyTabActivity} from '../src/renderer/src/tab-activity';

const modulePath='../src/main/terminal-activity/index';
const until=async(fn:()=>boolean)=>{for(let n=0;n<200;n++){if(fn())return;await new Promise(r=>setTimeout(r,25));}assert.fail('fixture observation deadline');};

test('Claude documented exec-form callback → real retained PTY poll → tab request/response observation (not job completion)',async()=>{
 assert.ok(existsSync(new URL('../src/main/terminal-activity/index.ts',import.meta.url)), 'native activity adapter must exist');
 const {prepareActivityLaunch}=await import(modulePath);
 const root=await mkdtemp(join(tmpdir(),'rift-activity-'));
 const fixture=join(root,'harmless.cjs');let launch:any;
 // This fixture consumes EXACT generated exec-form command + args. It does not run a provider.
 await writeFile(fixture,`const fs=require('node:fs'),cp=require('node:child_process');
 const args=process.argv.slice(2),settings=JSON.parse(fs.readFileSync(args[args.indexOf('--settings')+1],'utf8'));
 const emit=(event)=>{const h=settings.hooks[event][0].hooks[0];const r=cp.spawnSync(h.command,h.args,{input:JSON.stringify({session_id:'11111111-1111-1111-1111-111111111111',cwd:process.cwd(),hook_event_name:event,source:'startup',prompt:'SECRET PROMPT',last_assistant_message:'SECRET OUTPUT',transcript_path:'/must-not-read'})});if(r.status!==0||r.stdout.length)throw Error('non-observational helper');};
 process.stdin.setRawMode(true);emit('SessionStart');console.log('READY PID='+process.pid);emit('UserPromptSubmit');
 process.stdin.on('data',d=>{console.log('INPUT='+d.toString('hex'));if(d.toString()==='s')emit('Stop');});`);
 const service=new TerminalService(async()=>process.execPath,async()=>[],async(provider,mode,id,command,cwd,binding)=>{
   launch=await prepareActivityLaunch({help:claudeActivityHelp,provider,version:'2.1.340',command,args:[fixture],root:cwd,binding,runtime:process.execPath});return launch;
 });
 try{
  const state=await service.start(root,'claude','edit',80,24);
  await until(()=>service.read(state.id,0).state?.activity?.status==='working');
  let tab=advanceTabActivity(emptyTabActivity(),{root,session:service.read(state.id,0).state,visible:false});
  assert.equal(tab.status,'starting');assert.match(tab.label,/Request submitted/);assert.doesNotMatch(tab.label,/authenticated|completed/);
  const before=service.read(state.id,0);assert.match(before.data,/READY PID=/);assert.doesNotMatch(before.data,/INPUT=/);
  service.input(state.id,'s');await until(()=>service.read(state.id,0).state?.activity?.status==='response-observed');
  const after=service.read(state.id,0);assert.equal(after.state?.id,state.id);assert.equal(after.state?.status,'running');
  tab=advanceTabActivity(tab,{root,session:after.state,visible:false});assert.equal(tab.status,'response-observed');assert.equal(tab.attention,true);assert.match(tab.label,/Response received — check result/);assert.doesNotMatch(tab.label,/completed/);
  assert.equal((after.data.match(/INPUT=/g)||[]).length,1);assert.match(after.data,/INPUT=73/);assert.doesNotMatch(after.data,/INPUT=.*0d/);
  const files=execFileSync(process.execPath,['-e',`const f=require('node:fs');for(const n of f.readdirSync(process.argv[1]))if(n.endsWith('.json'))process.stdout.write(f.readFileSync(process.argv[1]+'/'+n));`,launch.directory],{encoding:'utf8'});assert.doesNotMatch(files,/SECRET PROMPT|SECRET OUTPUT|must-not-read/);
  service.input(state.id,'\x03');await until(()=>service.read(state.id,0).state?.activity?.status==='unknown');
  tab=advanceTabActivity(tab,{root,session:service.read(state.id,0).state,visible:false});assert.equal(tab.status,'session-active');assert.equal(tab.attention,false);
  service.reset();assert.equal(service.read(null,0).state,null);await until(()=>!existsSync(launch.directory));
 }finally{service.reset();await rm(root,{recursive:true,force:true});}
});
