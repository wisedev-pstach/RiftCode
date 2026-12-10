import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {prepareActivityLaunch} from '../src/main/terminal-activity';
import {advanceTabActivity,emptyTabActivity} from '../src/renderer/src/tab-activity';
const help='Options:\n  --settings <file-or-json>  Settings file or JSON string to load\n                            more settings from\n';
const base={provider:'claude' as const,version:'9.8.765',command:process.execPath,args:['--permission-mode','plan'],root:'/repo',binding:{sessionId:'owned-slot',generation:1},runtime:process.execPath};

test('future Claude with advertised additive settings accepts documented hooks; only actual callbacks observe response',async()=>{
 const launch=await prepareActivityLaunch({...base,help});
 try{
  assert.ok(launch.activity,'version must not decide capability');
  assert.deepEqual(launch.args.slice(0,2),base.args);
  assert.equal(launch.activity.poll().status,'unknown');
  const settings=JSON.parse(readFileSync(launch.args.at(-1)!,'utf8'));
  assert.deepEqual(Object.keys(settings),['hooks']);
  const emit=(event:string,extra:any={})=>{const hook=settings.hooks[event][0].hooks[0];const child=spawnSync(hook.command,hook.args,{input:JSON.stringify({cwd:base.root,session_id:'11111111-1111-1111-1111-111111111111',source:'startup',hook_event_name:event,...extra}),encoding:'utf8'});assert.equal(child.status,0,child.stderr);};
  emit('MessageDisplay',{turn_id:'t',message_id:'m',index:0,final:false});assert.equal(launch.activity.poll().status,'unknown','display without session/request handshake proves nothing');
  emit('SessionStart');assert.equal(launch.activity.poll().status,'unknown');
  emit('UserPromptSubmit');const pending=launch.activity.poll();assert.equal(pending.reason,'request-submitted');
  const tab=advanceTabActivity(emptyTabActivity(),{root:base.root,session:{id:base.binding.sessionId,cwd:base.root,provider:'claude',mode:'edit',status:'running',activity:pending},visible:false});assert.equal(tab.status,'starting');
  emit('MessageDisplay',{turn_id:'t',message_id:'m',index:0,final:false});assert.equal(launch.activity.poll().reason,'response-stream-observed');
  emit('Stop');assert.equal(launch.activity.poll().status,'response-observed');
  emit('UserPromptSubmit');assert.equal(launch.activity.poll().status,'working','a later request starts a new observed turn');emit('Stop');assert.equal(launch.activity.poll().status,'response-observed');
 }finally{launch.activity?.cleanup();}
});

test('missing or incompatible settings advertisement preserves normal argv, even for formerly pinned Claude',async()=>{
 for(const advertised of [undefined,'','--settings <boolean>  Replace settings','--settings <file-or-json> Replace all settings','x'.repeat(1024*1024+1)]){
  const launch=await prepareActivityLaunch({...base,version:'2.1.341',help:advertised});
  try{assert.equal(launch.activity,undefined);assert.deepEqual(launch.args,base.args);}finally{launch.activity?.cleanup();}
 }
});

test('future Claude denied/unknown hook policy with no callbacks stays static unknown, never guesses progress',async()=>{
 const launch=await prepareActivityLaunch({...base,help});
 try{
  assert.ok(launch.activity);
  for(let n=0;n<3;n++){
   const activity=launch.activity.poll();assert.equal(activity.status,'unknown');assert.equal(activity.reason,'waiting-hook');
   const tab=advanceTabActivity(emptyTabActivity(),{root:base.root,session:{id:base.binding.sessionId,cwd:base.root,provider:'claude',mode:'edit',status:'running',activity},visible:false});assert.equal(tab.status,'session-active');
  }
 }finally{launch.activity?.cleanup();}
});
