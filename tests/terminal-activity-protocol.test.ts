import {claudeActivityHelp} from './fixtures/claude-activity-help';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {readFileSync,writeFileSync,readdirSync,existsSync,symlinkSync,linkSync,chmodSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {prepareActivityLaunch,trustedRuntime} from '../src/main/terminal-activity';
import {providerArgs} from '../src/shared/terminal';
const sid='11111111-1111-1111-1111-111111111111';
async function setup(extra:any={}){
 const root=await mkdtemp(join(tmpdir(),'rift-activity-protocol-'));
 const launch=await prepareActivityLaunch({help:claudeActivityHelp,provider:'claude',version:'2.1.340',command:process.execPath,args:[],root,binding:{sessionId:'slot-pty',generation:2},runtime:process.execPath,...extra});
 const callback=launch.directory?JSON.parse(readFileSync(join(launch.directory,'settings.json'),'utf8')).hooks.UserPromptSubmit[0].hooks[0]:null;
 const emit=(event:string,fields:any={},raw?:string)=>{const result=spawnSync(callback.command,callback.args,{input:raw??JSON.stringify({session_id:sid,cwd:root,source:'startup',hook_event_name:event,...fields}),encoding:'utf8'});assert.equal(result.status,0);assert.equal(result.stdout,'');assert.equal(result.stderr,'');};
 return {root,launch,emit,cleanup:async()=>{launch.activity?.cleanup();await rm(root,{recursive:true,force:true});}};
}
test('mailbox signed provenance rejects wrong nonce/root/slot/MAC and replay, while helper discards prompt/transcript content',async()=>{
 const a=await setup(),b=await setup({binding:{sessionId:'other-slot',generation:2}});
 try{
  a.emit('SessionStart');a.emit('UserPromptSubmit',{prompt:'SECRET PROMPT',last_assistant_message:'SECRET OUTPUT',transcript_path:'/not-read'});
  const files=readdirSync(a.launch.directory!).filter(n=>/^e-/.test(n));const body=files.map(n=>readFileSync(join(a.launch.directory!,n),'utf8')).join('');assert.doesNotMatch(body,/SECRET|not-read|prompt|transcript/);
  const original=readFileSync(join(a.launch.directory!,files.at(-1)!),'utf8');
  const first=a.launch.activity!.poll();assert.equal(first.status,'working');
  writeFileSync(join(a.launch.directory!,'e-100.json'),original,{mode:0o600});assert.deepEqual(a.launch.activity!.poll(),first);
  writeFileSync(join(b.launch.directory!,'e-1.json'),original,{mode:0o600});assert.equal(b.launch.activity!.poll().status,'unknown');
  const tampered=JSON.parse(original);tampered.body=tampered.body.replace('slot-pty','foreign-slot');writeFileSync(join(a.launch.directory!,'e-999.json'),JSON.stringify(tampered),{mode:0o600});assert.deepEqual(a.launch.activity!.poll(),first);
  a.emit('Stop',{cwd:'/other'});a.emit('Stop',{session_id:'22222222-2222-2222-2222-222222222222'});a.emit('Stop',{agent_id:'background'});assert.deepEqual(a.launch.activity!.poll(),first);
 }finally{await a.cleanup();await b.cleanup();}
});
test('start missing/trust denied remains unknown; approval/idle are observations not success; StopFailure remains error',async()=>{
 const a=await setup();try{
  a.emit('UserPromptSubmit');a.emit('Stop');const missing=a.launch.activity!.poll();assert.equal(missing.status,'unknown');assert.equal(missing.reason,'callback-received');
  a.emit('SessionStart');a.emit('UserPromptSubmit');assert.equal(a.launch.activity!.poll().status,'working');
  a.emit('PermissionRequest');assert.equal(a.launch.activity!.poll().status,'waiting');
  a.emit('Notification',{notification_type:'idle_prompt'});assert.equal(a.launch.activity!.poll().reason,'provider-idle-observed');
  a.emit('StopFailure',{error:'api_error',error_details:'SECRET'});assert.equal(a.launch.activity!.poll().status,'error');
  a.emit('Stop');assert.equal(a.launch.activity!.poll().status,'error');
 }finally{await a.cleanup();}
});
test('oversize input, overfull mailbox, missing sequence and unsafe regular-file replacement fail to unknown, helpers stay silent exit zero',async()=>{
 for(const kind of ['input','quota','gap','symlink','hardlink'] as const){const a=await setup();try{
  a.emit('SessionStart');a.emit('UserPromptSubmit');assert.equal(a.launch.activity!.poll().status,'working');
  if(kind==='input')a.emit('Stop',{},' '.repeat(65537));
  if(kind==='quota'){for(let n=0;n<65;n++)a.emit('Notification',{notification_type:'idle_prompt'});assert.ok(existsSync(join(a.launch.directory!,'lost')));}
  if(kind==='gap'){a.emit('Notification',{notification_type:'idle_prompt'});a.emit('Stop');const files=readdirSync(a.launch.directory!).filter(n=>/^e-/.test(n)).sort();const {unlinkSync}=await import('node:fs');unlinkSync(join(a.launch.directory!,files[0]));}
  if(kind==='symlink'){await writeFile(join(a.root,'foreign'),'{}');symlinkSync(join(a.root,'foreign'),join(a.launch.directory!,'e-3.json'));}
  if(kind==='hardlink'){await writeFile(join(a.root,'foreign'),'{}');linkSync(join(a.root,'foreign'),join(a.launch.directory!,'e-3.json'));}
  assert.equal(a.launch.activity!.poll().status,'unknown',kind);
 }finally{await a.cleanup();}}
});
test('unsupported platform/capability/helper trust use original argv; no global config or process.env edits',async()=>{
 const before={...process.env},args=providerArgs('claude','review',sid);
 for(const extra of [{help:undefined},{platform:'win32'},{command:'C:\\claude.cmd'},{runtime:'/missing/node'},{provider:'opencode',version:'2.5.0'}]){
  const launch=await prepareActivityLaunch({help:claudeActivityHelp,provider:'claude',version:'2.1.340',command:process.execPath,args,root:'/repo',binding:{sessionId:'pty',generation:0},runtime:process.execPath,...extra} as any);assert.equal(launch.activity,undefined);assert.deepEqual(launch.args,args);
 }
 assert.deepEqual({...process.env},before);
});
test('runtime fingerprint rejects executable scripts even when named node and privately owned',async()=>{
 const root=await mkdtemp(join(tmpdir(),'rift-runtime-'));try{const file=join(root,'node');await writeFile(file,'#!/bin/sh\nexit 0\n',{mode:0o700});assert.equal(trustedRuntime(file),undefined);}finally{await rm(root,{recursive:true,force:true});}
});
