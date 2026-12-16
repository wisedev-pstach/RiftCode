import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {ChatLog} from '../src/main/review-chat/events';
import {ReviewChatService,reviewLaunch,reviewTurnArgs} from '../src/main/review-chat/service';
import {parsePrCommentProposals} from '../src/shared/review-request';

const lines=(events:unknown[])=>events.map(e=>JSON.stringify(e));

test('Claude stream: live text is replaced by the final block; tools settle; plan text is shown', () => {
  const log=new ChatLog('/repo');
  for(const line of lines([
    {type:'system',subtype:'init',session_id:'9b01c225-aa2a-4af0-9258-8807d95a30b1'},
    {type:'assistant',message:{content:[{type:'tool_use',id:'t1',name:'Bash',input:{command:'git diff abc -- src/a.ts'}}]},parent_tool_use_id:null},
    {type:'assistant',message:{content:[{type:'tool_use',id:'t2',name:'Read',input:{file_path:'/repo/src/a.ts'}}]},parent_tool_use_id:null},
    {type:'assistant',message:{content:[{type:'tool_use',id:'sub',name:'Read',input:{file_path:'/repo/x'}}]},parent_tool_use_id:'t9'},
    {type:'user',message:{content:[{type:'tool_result',tool_use_id:'t1',is_error:false}]}},
    {type:'user',message:{content:[{type:'tool_result',tool_use_id:'t2',is_error:true}]}},
    {type:'stream_event',event:{type:'content_block_start',content_block:{type:'text'}}},
    {type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text:'Find'}}},
    {type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text:'ings'}}},
  ]))log.event('claude',line);
  assert.equal(log.conversation,'9b01c225-aa2a-4af0-9258-8807d95a30b1');
  assert.deepEqual(log.items.map(i=>i.kind),['tool','tool','assistant']);
  assert.deepEqual(log.items.slice(0,2).map(i=>i.kind==='tool'&&[i.name,i.detail,i.status]),[['Run','git diff abc -- src/a.ts','done'],['Read','src/a.ts','failed']]);
  assert.deepEqual(log.items[2],{id:3,kind:'assistant',text:'Findings',live:true});
  log.event('claude',JSON.stringify({type:'assistant',message:{content:[{type:'text',text:'Findings: none.'}]}}));
  log.event('claude',JSON.stringify({type:'assistant',message:{content:[{type:'tool_use',id:'p',name:'ExitPlanMode',input:{plan:'## Plan text'}}]}}));
  log.event('claude',JSON.stringify({type:'result',subtype:'success',is_error:false,permission_denials:[]}));
  assert.deepEqual(log.items.slice(2).map(i=>i.kind==='assistant'&&i.text),['Findings: none.','## Plan text']);
  assert.equal(log.finished,true);assert.equal(log.failed,false);
});

test('Codex and OpenCode events become the same chat items', () => {
  const codex=new ChatLog('/repo');
  for(const line of lines([
    {type:'thread.started',thread_id:'01a261d4-c58e-7d03-835b-9685156ab3c2'},
    {type:'item.completed',item:{id:'i0',type:'agent_message',text:'Checking.'}},
    {type:'item.started',item:{id:'i1',type:'command_execution',command:"/bin/zsh -lc 'git log -1 --oneline'",status:'in_progress'}},
    {type:'item.completed',item:{id:'i1',type:'command_execution',command:"/bin/zsh -lc 'git log -1 --oneline'",exit_code:0}},
    {type:'turn.completed'},
  ]))codex.event('codex',line);
  assert.equal(codex.conversation,'01a261d4-c58e-7d03-835b-9685156ab3c2');
  assert.deepEqual(codex.items.map(i=>i.kind==='tool'?`${i.name} ${i.detail} ${i.status}`:i.kind),['assistant','Run git log -1 --oneline done']);
  assert.equal(codex.finished,true);
  const open=new ChatLog('/repo');
  for(const line of lines([
    {type:'tool_use',sessionID:'ses_d9e2afaf2ffeO2afiBjieNRODQ',part:{id:'p1',tool:'read',state:{status:'completed',input:{filePath:'/repo/package.json'}}}},
    {type:'text',sessionID:'ses_d9e2afaf2ffeO2afiBjieNRODQ',part:{id:'p2',text:'Done.'}},
    {type:'step_finish',sessionID:'ses_d9e2afaf2ffeO2afiBjieNRODQ',part:{reason:'stop'}},
  ]))open.event('opencode',line);
  assert.equal(open.conversation,'ses_d9e2afaf2ffeO2afiBjieNRODQ');
  assert.deepEqual(open.items.map(i=>i.kind==='tool'?`${i.name} ${i.detail}`:i.kind==='assistant'?i.text:i.kind),['Read package.json','Done.']);
  assert.equal(open.finished,true);
});

test('a Codex project instruction budget warning does not end the conversation',()=>{
  const warning='Loaded only 32768 of 85774 bytes from `/repo/AGENTS.md` in environment `local` under the 32768-byte project instruction budget. Trim your project instructions to fit the budget.';
  const log=new ChatLog('/repo');
  log.event('codex',JSON.stringify({type:'error',message:warning}));
  log.event('codex',JSON.stringify({type:'item.completed',item:{type:'error',id:'warning',message:warning}}));
  assert.equal(log.finished,false);
  assert.equal(log.failed,false);
  assert.deepEqual(log.items,[]);
  log.event('codex',JSON.stringify({type:'item.completed',item:{type:'agent_message',id:'reply',text:'Here is the draft.'}}));
  log.event('codex',JSON.stringify({type:'turn.completed'}));
  assert.equal(log.finished,true);
  assert.equal(log.failed,false);
  assert.deepEqual(log.items.map(item=>item.kind),['assistant']);

  log.beginTurn();
  log.event('codex',JSON.stringify({type:'turn.failed',error:{message:'Authentication failed.'}}));
  assert.equal(log.failed,true);
  assert.deepEqual(log.items.at(-1),{id:2,kind:'notice',tone:'error',text:'Authentication failed.'});
});

test('turn arguments stay read-only, continue the conversation and keep the prompt off the command line', () => {
  const claude=reviewTurnArgs('claude','9b01c225-aa2a-4af0-9258-8807d95a30b1');
  assert.deepEqual(claude.slice(0,4),['-p','--output-format','stream-json','--verbose']);
  assert.ok(claude.includes('plan'));assert.ok(claude.includes('none'));
  assert.equal(claude[claude.indexOf('--allowedTools')+1].split(',').every(tool=>/^Bash\(git [a-z-]+:\*\)$/.test(tool)),true);
  assert.deepEqual(claude.slice(-2),['--resume','9b01c225-aa2a-4af0-9258-8807d95a30b1']);
  assert.deepEqual(reviewTurnArgs('codex',null),['exec','--json','--sandbox','read-only','-c','approval_policy=never','-']);
  assert.deepEqual(reviewTurnArgs('codex','01a261d4-c58e-7d03-835b-9685156ab3c2').slice(0,3),['exec','resume','01a261d4-c58e-7d03-835b-9685156ab3c2']);
  assert.deepEqual(reviewTurnArgs('opencode','ses_d9e2afaf2ffeO2afiBjieNRODQ').slice(-2),['--session','ses_d9e2afaf2ffeO2afiBjieNRODQ']);
  assert.throws(()=>reviewTurnArgs('claude','; rm -rf /'),/Invalid provider session/);
  const win=reviewLaunch('C:\\Users\\me\\AppData\\Roaming\\npm\\codex.cmd',reviewTurnArgs('codex',null),'win32');
  assert.match(win.file,/cmd\.exe$/);assert.equal(win.verbatim,true);
  assert.equal(win.args.at(-1),'""C:\\Users\\me\\AppData\\Roaming\\npm\\codex.cmd" "exec" "--json" "--sandbox" "read-only" "-c" "approval_policy=never" "-""');
  assert.throws(()=>reviewLaunch('C:\\x.cmd',['a"&calc'],'win32'),/Unsafe/);
  assert.deepEqual(reviewLaunch('/usr/bin/claude',['-p'],'darwin'),{file:'/usr/bin/claude',args:['-p'],verbatim:false});
});

function fakeSpawn(record:{args:string[];input:string}[],script:(child:any)=>void){
  return ((file:string,args:string[])=>{
    const child:any=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();
    const stdin=new PassThrough();let input='';stdin.on('data',d=>input+=d);stdin.on('end',()=>{record.push({args,input});setImmediate(()=>script(child));});child.stdin=stdin;
    return {child,close:async()=>{}};
  }) as any;
}

test('service: one process per turn, follow-ups resume, Stop keeps the conversation', async () => {
  const runs:{args:string[];input:string}[]=[];
  const service=new ReviewChatService({resolveCommand:async()=>'/usr/bin/claude',sessions:async()=>[],environment:()=>({}),help:async()=>'--permission-prompts --include-partial-messages',
    spawn:fakeSpawn(runs,child=>{child.stdout.write(lines([{type:'system',session_id:'9b01c225-aa2a-4af0-9258-8807d95a30b1'},{type:'assistant',message:{content:[{type:'text',text:'PR-COMMENT src/a.ts:3 :: tiny nit'}]}},{type:'result',subtype:'success'}]).join('\n')+'\n');child.stdout.end();child.emit('exit',0);})});
  await service.send(process.cwd(),{provider:'claude',text:'Review the code.',title:'Complete comparison'});
  const idle=async()=>{for(let i=0;i<100;i++){const s=service.read(-1)!;if(s.status==='idle')return s;await new Promise(r=>setTimeout(r,5));}throw new Error('never idle');};
  let state=await idle();
  assert.equal(runs[0].input,'Review the code.');
  assert.ok(!runs[0].args.includes('Review the code.'),'prompt only via stdin');
  assert.deepEqual(state.items.map(i=>i.kind),['user','assistant']);
  assert.equal(state.conversation,'9b01c225-aa2a-4af0-9258-8807d95a30b1');
  assert.deepEqual(parsePrCommentProposals(state.items.filter(i=>i.kind==='assistant').map(i=>(i as any).text).join('\n')),[{filePath:'src/a.ts',line:3,text:'tiny nit'}]);
  await service.send(process.cwd(),{provider:'claude',text:'and the tests?'},{instructions:'Draft a Markdown brief.'});
  state=await idle();
  assert.deepEqual(runs[1].args.slice(-2),['--resume','9b01c225-aa2a-4af0-9258-8807d95a30b1']);
  assert.equal(runs[1].input,'Draft a Markdown brief.\n\nand the tests?');
  assert.equal(state.items.filter(item=>item.kind==='user').at(-1)?.text,'and the tests?');
  let checks=0;
  await assert.rejects(service.send(process.cwd(),{provider:'claude',text:'obsolete message'},{assertCurrent:()=>{
   if(++checks===2)throw new Error('Chat scope changed.');
  }}),/Chat scope changed/);
  assert.equal(runs.length,2);
  await assert.rejects(service.send(process.cwd(),{provider:'codex',text:'hi'}),/new conversation/);
  assert.equal(service.read(state.revision),null,'unchanged state is not resent');
  service.reset();
  assert.deepEqual(service.read(-1)!.items,[]);
});

test('service: a turn that never finishes reports it instead of failing silently', async () => {
  const service=new ReviewChatService({resolveCommand:async()=>'/usr/bin/claude',sessions:async()=>[],environment:()=>({}),help:async()=>'',
    spawn:fakeSpawn([],child=>{child.stderr.write('Error: not logged in');child.stdout.end();child.emit('exit',1);})});
  await service.send(process.cwd(),{provider:'claude',text:'x'});
  for(let i=0;i<100&&service.read(-1)!.status!=='idle';i++)await new Promise(r=>setTimeout(r,5));
  const last=service.read(-1)!.items.at(-1)!;
  assert.equal(last.kind,'notice');assert.match((last as any).text,/sign in/);
  await assert.rejects(service.send(process.cwd(),{provider:'claude',text:'x',resume:'not-an-id'}),/Invalid provider session/);
});
