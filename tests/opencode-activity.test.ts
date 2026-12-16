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

test('Mini renders inline activity and the private channel accepts only recovery notices',async t=>{
  const bridge=new OpenCodeActivity();
  t.after(()=>bridge.close());
  const env=await bridge.start(process.cwd());
  assert.deepEqual(JSON.parse(env.OPENCODE_CLI_CONFIG_CONTENT).mini,{
    tools:'show',thinking:'show',shell_output:'hide'
  });
  const socket=()=>connect(+env.RIFT_ACTIVITY_PORT,'127.0.0.1');
  const bad=socket();
  bad.end('wrong\nempty\n');
  await once(bad,'close');
  assert.equal(bridge.snapshot(),undefined);
  const client=socket();
  client.write(env.RIFT_ACTIVITY_TOKEN+'\nturn\nretry\n');
  await waitUntil(()=>!!bridge.snapshot()?.includes('Retrying'));
  client.write('end\n');
  await waitUntil(()=>bridge.snapshot()===undefined);
  client.write('empty\n');
  await waitUntil(()=>!!bridge.snapshot()?.includes('No tool call'));
  client.write('turn\n');
  await waitUntil(()=>bridge.snapshot()===undefined);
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
