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

test('activity authenticates, separates interleaved calls and clears the previous turn',async t=>{
  const bridge=new OpenCodeActivity();
  t.after(()=>bridge.close());
  const env=await bridge.start(process.cwd());
  const socket=()=>connect(+env.RIFT_ACTIVITY_PORT,'127.0.0.1');
  const bad=socket();
  bad.end('wrong\n["thinking","",""]\n');
  await once(bad,'close');
  assert.deepEqual(bridge.snapshot(),[]);
  const client=socket();
  const send=(...args:string[])=>client.write(JSON.stringify(args)+'\n');
  client.write(env.RIFT_ACTIVITY_TOKEN+'\n');
  send('turn','','');
  send('thinking','','');
  send('delta','part','');
  send('tool','shell','1');
  send('thought','finished','');
  send('tool','read','2');
  send('done','','2');
  send('failed','','1');
  send('end','','');
  await waitUntil(()=>bridge.snapshot()[1]?.status==='failed');
  assert.deepEqual(bridge.snapshot().map(i=>[i.label,i.text,i.status]),[
    ['Thinking','finished','done'],['shell','','failed'],['read','','done']
  ]);
  send('turn','','');
  for(let i=0;i<30;i++)send('tool','read',String(i));
  await waitUntil(()=>bridge.snapshot().at(-1)?.id==='29');
  assert.equal(bridge.snapshot().length,24);
  bridge.close();
  assert.equal(bridge.snapshot().at(-1)?.status,'stopped');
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
