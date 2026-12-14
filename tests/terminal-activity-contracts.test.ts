import {claudeActivityHelp} from './fixtures/claude-activity-help';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {existsSync,readFileSync,writeFileSync,readdirSync,symlinkSync,linkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync,execFileSync} from 'node:child_process';
import {parse} from 'smol-toml';
import {prepareActivityLaunch,trustedRuntime} from '../src/main/terminal-activity';
import {providerArgs} from '../src/shared/terminal';
import {TerminalService,terminalLaunch} from '../src/main/terminal-service';
import {advanceTabActivity,emptyTabActivity} from '../src/renderer/src/tab-activity';
const until=async(fn:()=>boolean)=>{for(let n=0;n<300;n++){if(fn())return;await new Promise(r=>setTimeout(r,20));}assert.fail('harmless fixture deadline');};
const binding={sessionId:'main-slot-a',generation:7};
const uuid='11111111-1111-1111-1111-111111111111';
async function prepared(provider:'claude'|'codex',root:string,extra:any={}){return prepareActivityLaunch({help:claudeActivityHelp,provider,version:provider==='claude'?'2.1.340':'0.175.0',command:process.execPath,args:providerArgs(provider,'review'),root,binding,runtime:process.execPath,...extra});}
function callback(launch:any,provider:string,event:string,input:any){
 const payload=JSON.stringify({session_id:uuid,cwd:input.cwd,hook_event_name:event,...input});
 let result;
 if(provider==='claude'){const config=JSON.parse(readFileSync(launch.args.at(-1),'utf8')),h=config.hooks[event][0].hooks[0];result=spawnSync(h.command,h.args,{input:payload,encoding:'utf8'});}
 else{const key=launch.args.find((s:string)=>s.startsWith(`hooks.${event}=`));assert.ok(key);const config=parse(key) as any;result=spawnSync('/bin/sh',['-c',config.hooks[event][0].hooks[0].command],{input:payload,encoding:'utf8'});}
 assert.equal(result.status,0,result.stderr);assert.equal(result.stdout,'');assert.equal(result.stderr,'');
}

test('Codex native trusted-hook contract: fresh/resume exact TOML, no notify overwrite; old turn/duplicate/child events cannot colour a newer request',async()=>{
 const root=await mkdtemp(join(tmpdir(),'rift-codex-activity-'));
 try{for(const resumeSessionId of [undefined,uuid]){
  const args=providerArgs('codex','review',resumeSessionId),launch=await prepared('codex',root,{args,resumeSessionId});assert.ok(launch.activity);assert.deepEqual(launch.args.slice(0,args.length),args);assert.doesNotMatch(launch.args.join(' '),/notify=|trusted_hash|state\.|bypass|CODEX_HOME/);
  try{
   callback(launch,'codex','SessionStart',{cwd:root,source:resumeSessionId?'resume':'startup'});
   callback(launch,'codex','UserPromptSubmit',{cwd:root,turn_id:'turn-one',prompt:'DISCARD'});
   assert.equal(launch.activity.poll().status,'working');
   callback(launch,'codex','Stop',{cwd:root,turn_id:'turn-one',stop_hook_active:false,last_assistant_message:'DISCARD'});assert.equal(launch.activity.poll().status,'response-observed');
   callback(launch,'codex','UserPromptSubmit',{cwd:root,turn_id:'turn-two',prompt:'DISCARD'});const newer=launch.activity.poll();assert.equal(newer.status,'working');
   callback(launch,'codex','Stop',{cwd:root,turn_id:'turn-one'});assert.deepEqual(launch.activity.poll(),newer);
   callback(launch,'codex','UserPromptSubmit',{cwd:root,turn_id:'turn-one'});assert.deepEqual(launch.activity.poll(),newer);
   callback(launch,'codex','Stop',{cwd:root,turn_id:'turn-two',agent_id:'subagent'});assert.deepEqual(launch.activity.poll(),newer);
   callback(launch,'codex','PermissionRequest',{cwd:root,turn_id:'turn-two'});assert.equal(launch.activity.poll().status,'waiting');
   callback(launch,'codex','Interrupt',{cwd:root,turn_id:'turn-two'});assert.equal(launch.activity.poll().status,'cancelled');
   callback(launch,'codex','Stop',{cwd:root,turn_id:'turn-two'});assert.equal(launch.activity.poll().status,'cancelled','late Stop must not erase cancellation');
  }finally{launch.activity.cleanup();}
 }}finally{await rm(root,{recursive:true,force:true});}
});

for(const version of ['2.1.337','2.1.341'])test(`Claude ${version} real display callbacks report responding, not submission or tool permission as processing`,async()=>{
 const root=await mkdtemp(join(tmpdir(),'rift-claude-display-'));const launch=await prepared('claude',root,{version});
 try{
  assert.ok(launch.activity,'verified released Claude supports private observer');
  assert.equal(launch.args.at(-2),'--settings');
  const settings=JSON.parse(readFileSync(launch.args.at(-1)!,'utf8'));
  assert.deepEqual(Object.keys(settings),['hooks'],'additive observer configuration only');
  const display=settings.hooks.MessageDisplay[0].hooks[0];
  assert.deepEqual(Object.keys(display),['type','command','args','timeout']);assert.equal(display.type,'command');assert.equal(display.timeout,1);
  assert.equal(display.command,trustedRuntime(process.execPath)!.path);assert.equal(display.args.length,2);
  assert.ok(display.args.every((p:string)=>p.startsWith(launch.directory!+'/')));
  callback(launch,'claude','SessionStart',{cwd:root,source:'startup'});
  callback(launch,'claude','UserPromptSubmit',{cwd:root});
  let tab=advanceTabActivity(emptyTabActivity(),{root,session:{id:binding.sessionId,cwd:root,provider:'claude',mode:'edit',status:'running',activity:launch.activity.poll()},visible:false});assert.equal(tab.status,'starting');
  callback(launch,'claude','MessageDisplay',{cwd:root,turn_id:'turn-1',message_id:'message-1',index:0,final:false,delta:'DISCARD private response'});
  const responding=launch.activity.poll();assert.equal(responding.status,'working');assert.equal(responding.reason,'response-stream-observed');
  tab=advanceTabActivity(tab,{root,session:{id:binding.sessionId,cwd:root,provider:'claude',mode:'edit',status:'running',activity:responding},visible:false});assert.equal(tab.status,'working');assert.match(tab.label,/Responding/);
  callback(launch,'claude','PermissionRequest',{cwd:root});assert.equal(launch.activity.poll().status,'waiting');
  callback(launch,'claude','MessageDisplay',{cwd:root,turn_id:'turn-1',message_id:'message-1',index:1,final:true,delta:''});assert.equal(launch.activity.poll().status,'working','message final is not whole-turn completion');
  callback(launch,'claude','Stop',{cwd:root});assert.equal(launch.activity.poll().status,'response-observed');
  callback(launch,'claude','UserPromptSubmit',{cwd:root});const next=launch.activity.poll();assert.equal(next.status,'working');assert.equal(next.reason,'request-submitted');
  callback(launch,'claude','MessageDisplay',{cwd:root,turn_id:'turn-2',message_id:'new',index:0,final:false,delta:'next'});assert.equal(launch.activity.poll().reason,'response-stream-observed');
 }finally{launch.activity?.cleanup();await rm(root,{recursive:true,force:true});}
});

test('Claude sequenced submissions start a new turn after Stop; a mid-turn submission keeps working',async()=>{
 const root=await mkdtemp(join(tmpdir(),'rift-claude-correlation-'));const launch=await prepared('claude',root);
 try{
  callback(launch,'claude','SessionStart',{cwd:root,source:'startup'});callback(launch,'claude','UserPromptSubmit',{cwd:root,prompt:'discard'});assert.equal(launch.activity!.poll().status,'working');
  callback(launch,'claude','Stop',{cwd:root,stop_hook_active:false});assert.equal(launch.activity!.poll().status,'response-observed');
  callback(launch,'claude','UserPromptSubmit',{cwd:root,prompt:'new request'});const second=launch.activity!.poll();assert.equal(second.status,'working');assert.equal(second.runId,'2');
  callback(launch,'claude','UserPromptSubmit',{cwd:root,prompt:'queued'});assert.equal(launch.activity!.poll().runId,'2','mid-turn submission does not reset the turn');
  callback(launch,'claude','Stop',{cwd:root,stop_hook_active:true});assert.equal(launch.activity!.poll().status,'response-observed');
  callback(launch,'claude','Notification',{cwd:root,notification_type:'idle_prompt'});assert.equal(launch.activity!.poll().status,'response-observed','idle after Stop keeps the finished outline');
 }finally{launch.activity?.cleanup();await rm(root,{recursive:true,force:true});}
});
