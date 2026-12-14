// Runs only in Electron's Node mode; no provider, GUI, authentication or model.
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {prepareActivityLaunch} from '../../src/main/terminal-activity';
import {advanceTabActivity,emptyTabActivity} from '../../src/renderer/src/tab-activity';
const root=mkdtempSync(join(tmpdir(),'rift-electron-observer-'));
(async()=>{
 const p=await prepareActivityLaunch({provider:'claude',version:'2.1.341',help:'  --settings <file-or-json> Settings file or JSON string to load more settings from',command:'/native/claude',args:['--permission-mode','default'],root,binding:{sessionId:'owned-electron',generation:4}});
 try{
 assert.ok(p.activity,'observer installed');const settings=JSON.parse(readFileSync(p.args[p.args.indexOf('--settings')+1],'utf8'));
 const h=settings.hooks.SessionStart[0].hooks[0];assert.equal(h.command,'/usr/bin/env');assert.ok(h.args.includes(process.execPath),'uses current Electron, not external Node');
 if(process.env.RIFT_ACTIVITY_OFFICIAL_CLAUDE){
  // Only the documented no-model --help route. This does not validate hook policy/schema.
  const help=spawnSync(process.env.RIFT_ACTIVITY_OFFICIAL_CLAUDE,[...p.args,'--help'],{input:'',encoding:'utf8',timeout:5000,maxBuffer:1024*1024,cwd:root,env:{HOME:root,CLAUDE_CONFIG_DIR:root,PATH:'/usr/bin:/bin'}});
  assert.equal(help.status,0,help.stderr);assert.match(help.stdout,/--settings <file-or-json>/);
  console.log(JSON.stringify({officialClaude:'2.1.341 Linux artifact',probe:'generated launch argv + --help',exit:help.status,modelCalls:0,hookSchemaValidated:false}));
 }
 assert.equal(p.activity.poll().reason,'waiting-hook');
 const emit=(event:string,extra={})=>{const hook=settings.hooks[event][0].hooks[0];const r=spawnSync(hook.command,hook.args,{input:JSON.stringify({hook_event_name:event,session_id:'11111111-1111-1111-1111-111111111111',cwd:root,source:'startup',...extra}),env:{...process.env,NODE_OPTIONS:'--require=/must-not-load'}});assert.equal(r.status,0,String(r.stderr));assert.equal(r.stdout.length,0,'no decision/output alteration');};
 emit('SessionStart');assert.equal(p.activity.poll().reason,'callback-received');
 emit('UserPromptSubmit');assert.equal(p.activity.poll().reason,'request-submitted');
 emit('MessageDisplay',{turn_id:'t1',message_id:'m1',index:0,final:false,delta:'discard public fixture'});assert.equal(p.activity.poll().reason,'response-stream-observed');
 emit('Stop');const observed=p.activity.poll();assert.equal(observed.status,'response-observed');
 const tab=advanceTabActivity(emptyTabActivity(),{root,visible:false,session:{id:'owned-electron',cwd:root,provider:'claude',mode:'edit',status:'running',activity:observed}});assert.equal(tab.status,'response-observed');
 emit('UserPromptSubmit');assert.equal(p.activity.poll().reason,'correlation-lost');
 console.log(JSON.stringify({electron:process.versions.electron,runtime:'exact current Electron',callback:'exec-form /usr/bin/env',initial:'waiting-hook',session:'callback-received',stop:tab.status,repeat:'correlation-lost',silentHelper:true,modelCalls:0}));
 }finally{p.activity?.cleanup();rmSync(root,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
