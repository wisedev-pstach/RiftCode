import test from 'node:test';
import assert from 'node:assert/strict';
import {connect} from 'node:net';
import {once} from 'node:events';
import {OpenCodeActivity} from '../src/main/opencode-activity';
import {openCodeInteractiveArgs} from '../src/shared/terminal';
import {observe} from '../resources/opencode/index.js';

test('private Mini keeps agent mode and falls back on older CLIs',()=>{
  assert.deepEqual(openCodeInteractiveArgs('review',undefined,'mini --standalone'),['mini','--standalone','--agent','plan']);
  assert.deepEqual(openCodeInteractiveArgs('edit',undefined,'mini'),['mini','--agent','build']);
});

test('Mini keeps tools inline and sends thinking separately for folding',async t=>{
  const bridge=new OpenCodeActivity();
  t.after(()=>bridge.close());
  const env=await bridge.start(process.cwd());
  assert.deepEqual(JSON.parse(env.OPENCODE_CLI_CONFIG_CONTENT).mini,{
    tools:'show',thinking:'hide',shell_output:'hide'
  });
  const socket=()=>connect(+env.RIFT_ACTIVITY_PORT,'127.0.0.1');
  const bad=socket();
  bad.end('wrong\nempty\n');
  await once(bad,'close');
  assert.equal(bridge.snapshot(),undefined);
  const client=socket();
  client.write(env.RIFT_ACTIVITY_TOKEN+'\nturn\nretry\n');
  await waitUntil(()=>!!bridge.snapshot()?.includes('Retrying'));
  assert.equal(bridge.poll()?.status,'working');
  client.write('thinking\n["delta","first"]\n');
  await waitUntil(()=>bridge.thinking()?.text==='first');
  client.write('["thought","first"]\nthinking\n["thought","second"]\n');
  await waitUntil(()=>bridge.thinking()?.text==='first\n\nsecond');
  assert.equal(bridge.thinking()?.streaming,false);
  client.write('end\n');
  await waitUntil(()=>bridge.snapshot()===undefined);
  assert.equal(bridge.poll()?.status,'response-observed');
  client.write('turn\nempty\n');
  await waitUntil(()=>!!bridge.snapshot()?.includes('No tool call'));
  assert.equal(bridge.poll()?.status,'error');
  client.write('turn\ninterrupted\n');
  await waitUntil(()=>bridge.poll()?.status==='cancelled');
  client.write('turn\nfailed\n');
  await waitUntil(()=>bridge.poll()?.status==='error');
  client.write('turn\n');
  await waitUntil(()=>bridge.poll()?.runId==='5');
  client.end();
  await waitUntil(()=>bridge.poll()?.status==='unknown');
  await waitUntil(()=>bridge.thinking()===undefined);
});

async function waitUntil(check:()=>boolean){
  for(let i=0;i<100&&!check();i++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.ok(check());
}

test('only an empty local GPT-OSS tool finish gets one recovery attempt',async()=>{
  for(const mode of ['empty','other','cancel','called','answer']){
    let prompts=0;
    const notices:string[]=[];
    const ctx={session:{
      hook:async (_:string,fn:Function)=>fn({sessionID:'a',model:{providerID:mode==='other'?'other':'omlx',id:'gpt-oss-20b'},tools:{}}),
      prompt:async()=>{prompts++}
    }};
    async function* events(){
      for(let i=0;i<(mode==='empty'?2:1);i++){
        const data={sessionID:'a',finish:'tool-calls',delta:'answer'};
        yield {type:'session.execution.started',data};
        yield {type:'session.step.started',data};
        if(mode==='called')yield {type:'session.tool.called',data};
        if(mode==='answer')yield {type:'session.text.delta',data};
        yield {type:'session.step.ended',data};
        yield {type:mode==='cancel'?'session.execution.interrupted':'session.execution.succeeded',data};
      }
    }
    await observe(ctx,events(),(type:string)=>notices.push(type));
    assert.equal(prompts,mode==='empty'?1:0);
    if(mode==='empty')assert.deepEqual(notices,['turn','retry','empty']);
  }
});

import {createRequire} from 'node:module';
import {ThinkingHistory} from '../src/renderer/src/opencode-thinking';
test('each Mini prompt gets one disclosure on a blank row without changing scrollback',async()=>{
  const {Terminal}=createRequire(import.meta.url)('@xterm/xterm');
  const terminal=new Terminal({cols:60,rows:18});
  const history=new ThinkingHistory();
  const write=(text:string)=>new Promise<void>(resolve=>terminal.write(text,resolve));
  const state={id:'a',provider:'opencode',mode:'edit',cwd:'/',status:'running'} as const;
  const update=(turn:number,text:string)=>history.update(terminal,{...state,openCodeThinking:{turn,text,streaming:false}});
  await write('› prompt\r\n\r\n$ git status\r\n\r\nanswer\r\n');
  update(1,'first');
  update(1,'complete');
  await write('\r\n› next\r\n\r\nresponse');
  update(2,'second');
  assert.deepEqual(history.visible(terminal).map(t=>[t.row,t.text]),[[1,'complete'],[7,'second']]);
  assert.equal(terminal.buffer.active.getLine(2).translateToString(true),'$ git status');
  await write('\r\n$ tool'.repeat(25));
  assert.equal(history.visible(terminal).find(item=>item.turn===2)?.row,-1);
  terminal.reset();
  update(2,'still available');
  assert.equal(history.visible(terminal)[0]?.text,'still available');
  await write('› next\r\n\r\nresponse');
  update(2,'restored');
  assert.deepEqual(history.visible(terminal).map(t=>[t.row,t.text]),[[1,'restored']]);
  history.update(terminal,null);
  assert.deepEqual(history.visible(terminal),[]);
  terminal.dispose();
});

import {formattedReply,replyRange} from '../src/renderer/src/opencode-reply';

test('formatted Mini replies cover only matched answer rows and leave input and tools alone',async()=>{
  const {Terminal}=createRequire(import.meta.url)('@xterm/xterm');
  const terminal=new Terminal({cols:90,rows:24});
  const write=(text:string)=>new Promise<void>(resolve=>terminal.write(text,resolve));
  await write('› check\r\n\r\n→ Read file\r\n\r\nVerification\r\n- Build succeeded\r\n.Run()\r\n\r\nBuild · Qwen · 7m 7s\r\n\r\n┃ ');
  const markdown='## Verification\n\n- Build succeeded\n\n```cs\n.Run()\n```';
  assert.deepEqual(replyRange(terminal,markdown),{first:4,end:8});
  assert.equal(replyRange(terminal,'different response'),undefined);
  const html=formattedReply(markdown+'\n\n<img src=x>\n\n![image](https://example.invalid)',[],'/');
  assert.match(html,/<h2>Verification/);
  assert.match(html,/<ul>/);
  assert.match(html,/<pre><code>/);
  assert.doesNotMatch(html,/<img|<script/);
  await write('\r\nPermission required\r\n');
  assert.equal(replyRange(terminal,markdown),undefined);
  terminal.dispose();
});

test('Mini forwards the final reply separately from intermediate tool commentary',async()=>{
  async function* events(){
    for(const [type,text] of [['execution.started'],['step.started'],['text.ended','Checking files'],['tool.called'],['step.started'],['text.ended','## Done'],['execution.succeeded']]){
      yield {type:'session.'+type,data:{sessionID:'a',text}};
    }
  }
  const replies:string[]=[];
  await observe({session:{hook:async()=>{}}},events(),(kind:string,text:string)=>{if(kind==='reply')replies.push(text)});
  assert.deepEqual(replies,['## Done']);
});
