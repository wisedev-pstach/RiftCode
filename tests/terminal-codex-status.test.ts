import test from 'node:test';
import assert from 'node:assert/strict';
import {CodexStatus} from '../src/main/terminal-activity/codex-status';
import {advanceTabActivity,emptyTabActivity} from '../src/renderer/src/tab-activity';

const frame=(state:string)=>`\x1b]7501;state=${state}:app=codex\x1b\\`;
test('Codex native activity survives arbitrary PTY splits and settles once per turn',()=>{
  const status=new CodexStatus();
  assert.equal(status.read(frame('idle')+'Working'+frame('working').replace('codex','other')),undefined);
  for(const char of frame('working'))status.read(char);
  const activity=status.read('');
  assert.equal(activity?.status,'working');
  const session={id:'a',provider:'codex',mode:'edit',cwd:'/',status:'running',activity} as const;
  const tab=advanceTabActivity(emptyTabActivity(),{root:'/',session,visible:false});
  assert.equal(tab.status,'working');
  assert.equal(status.read(frame('working')),activity);
  const done=status.read(frame('done')+frame('idle'));
  assert.equal(done?.status,'response-observed');
  assert.equal(advanceTabActivity(tab,{root:'/',session:{...session,activity:done},visible:false}).attention,true);
  assert.equal(status.read(frame('working').replace('\x1b\\','\x07'))?.runId,'2');
  assert.equal(status.read(frame('idle'))?.status,'unknown');
});
