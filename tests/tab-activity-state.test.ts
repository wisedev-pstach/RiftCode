import {test} from 'node:test';
import assert from 'node:assert/strict';
import {advanceTabActivity,emptyTabActivity} from '../src/renderer/src/tab-activity';
const session={id:'one',cwd:'/repo',provider:'claude' as const,mode:'edit' as const,status:'running' as const};
test('live PTY is honestly Session active, exit is Session ended, attention only acknowledged by own visible tab',()=>{
 let state=advanceTabActivity(emptyTabActivity(),{root:'/repo',session,visible:false});
 assert.equal(state.status,'session-active');assert.equal(state.label,'Claude Code · Session active — turn activity unavailable');
 state=advanceTabActivity(state,{root:'/repo',session:{...session,status:'exited',exitCode:0},visible:false});
 assert.equal(state.status,'ended');assert.equal(state.attention,true);
 state=advanceTabActivity(state,{root:'/repo',session:{...session,status:'exited',exitCode:0},visible:false});assert.equal(state.attention,true);
 state=advanceTabActivity(state,{root:'/repo',session:{...session,status:'exited',exitCode:0},visible:true});assert.equal(state.attention,false);
});
test('structured events fence scope/session/sequence; new run clears completion, cancelled/error never complete',()=>{
 const input={root:'/repo',session,visible:false};
 const event={root:'/repo',sessionId:'one',runId:'run1',sequence:1,status:'working' as const};
 let state=advanceTabActivity(emptyTabActivity(),{...input,activity:event});assert.equal(state.status,'working');
 state=advanceTabActivity(state,{...input,activity:{...event,sequence:2,status:'completed'}});assert.equal(state.attention,true);assert.equal(state.status,'completed');
 state=advanceTabActivity(state,{...input,visible:true,activity:{...event,sequence:2,status:'completed'}});assert.equal(state.attention,false);
 state=advanceTabActivity(state,{...input,activity:{...event,sequence:2,status:'completed'}});assert.equal(state.attention,false);
 state=advanceTabActivity(state,{...input,activity:{...event,runId:'run2',sequence:3}});assert.equal(state.status,'working');assert.equal(state.attention,false);
 state=advanceTabActivity(state,{...input,activity:{...event,sequence:2,status:'completed'}});assert.equal(state.status,'working');
 for(const status of ['cancelled','error'] as const){state=advanceTabActivity(state,{...input,activity:{...event,sequence:4,status}});assert.notEqual(state.status,'completed');}
 for(const activity of [{...event,root:'/old',sequence:9,status:'completed' as const},{...event,sessionId:'old',sequence:9,status:'completed' as const}]){state=advanceTabActivity(state,{...input,activity});assert.notEqual(state.status,'completed');}
 state=advanceTabActivity(state,{root:'/new',session,visible:false,activity:{...event,sequence:10,status:'completed'}});assert.equal(state.status,'idle');assert.equal(state.attention,false);
 assert.equal(advanceTabActivity(state,{root:'/new',session,error:'old failure',disconnected:true,starting:true,visible:false}).status,'idle');
});
test('response observation is distinct from approval and verified completion, unknown clears working',()=>{
 const input={root:'/repo',session,visible:false};
 const event={root:'/repo',sessionId:'one',runId:'run',sequence:1,status:'working' as const};
 let state=advanceTabActivity(emptyTabActivity(),{...input,activity:event});
 state=advanceTabActivity(state,{...input,activity:{...event,sequence:2,status:'response-observed'}});
 assert.equal(state.status,'response-observed');assert.match(state.label,/Response received — check result/);assert.equal(state.attention,true);
 state=advanceTabActivity(state,{...input});assert.equal(state.attention,true);
 state=advanceTabActivity(state,{...input,visible:true});assert.equal(state.attention,false);
 state=advanceTabActivity(state,{...input});assert.equal(state.attention,false);
 state=advanceTabActivity(state,{...input,activity:{...event,sequence:3,status:'waiting',reason:'approval-request-observed'}});assert.equal(state.status,'waiting');assert.match(state.label,/Approval/);
 state=advanceTabActivity(state,{...input,activity:{...event,sequence:4,status:'completed'}});assert.match(state.label,/Finished processing/);
 state=advanceTabActivity(state,{...input,activity:{...event,sequence:5}});assert.equal(state.status,'working');
 state=advanceTabActivity(state,{...input,activity:{...event,sequence:6,status:'unknown'}});assert.equal(state.status,'session-active');
 state=advanceTabActivity(state,{...input,activity:{...event,sequence:6,status:'unknown'}});assert.equal(state.status,'session-active');
});
test('submission is not proof processing passed provider policy',()=>{
 const state=advanceTabActivity(emptyTabActivity(),{root:'/repo',session,visible:false,activity:{root:'/repo',sessionId:'one',runId:'run',sequence:1,status:'working',reason:'request-submitted'}});
 assert.equal(state.status,'starting');assert.match(state.label,/policy\/start pending/);
});
test('starting resets badges, missing session is stopped not success; live errors and nonzero exit remain errors',()=>{
 let state=advanceTabActivity(emptyTabActivity(),{root:'/repo',session:{...session,status:'exited',exitCode:0},visible:false});
 state=advanceTabActivity(state,{root:'/repo',session:null,starting:true,visible:false});assert.equal(state.status,'starting');assert.equal(state.attention,false);
 state=advanceTabActivity(state,{root:'/repo',session,visible:false});
 state=advanceTabActivity(state,{root:'/repo',session:null,visible:false});assert.equal(state.status,'stopped');
 assert.equal(advanceTabActivity(state,{root:'/repo',session:{...session,status:'exited',exitCode:2},visible:false}).status,'error');
 assert.equal(advanceTabActivity(state,{root:'/repo',session,error:'Lost connection',visible:false}).status,'error');
});
