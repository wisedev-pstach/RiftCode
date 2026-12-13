import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanBriefing} from '../src/main/context-generation/service';
import {decodeProviderOutput,supportedProviderVersion} from '../src/main/context-generation/process';
import {GenerationManager} from '../src/main/context-generation/manager';
import type {ContextBinding} from '../src/main/context-manager';
import type {NativeGenerationService} from '../src/main/context-generation/native';

test('briefing narration before the content is dropped; content and headings are kept',()=>{
 assert.equal(cleanBriefing("I've read the main code paths and am writing the briefing now.\n\n**Intent.** Adds storage."),'**Intent.** Adds storage.');
 assert.equal(cleanBriefing("I've read the key files and both Confluence pages; here is the briefing.\n\n**Intent.** X"),'**Intent.** X');
 assert.equal(cleanBriefing('Here is the briefing:\n\n## Architecture\n\n- a'),'## Architecture\n\n- a');
 assert.equal(cleanBriefing('# Branch briefing\n\nBody'),'# Branch briefing\n\nBody');
 // A real first paragraph is never mistaken for narration.
 const real='I18n strings move to the shared catalogue in this branch.\n\nMore.';
 assert.equal(cleanBriefing("Here's what this branch does: it adds a shared cache for prices, reused by every pricing endpoint and invalidated on each import, which matters for review because stale prices were the last incident and this change touches all of them.\n\nMore."),"Here's what this branch does: it adds a shared cache for prices, reused by every pricing endpoint and invalidated on each import, which matters for review because stale prices were the last incident and this change touches all of them.\n\nMore.");
 assert.equal(cleanBriefing(real),real);
});

test('briefing output is sanitised and bounded instead of failing a finished run',()=>{
 assert.equal(cleanBriefing('```markdown\n**Intent.** Y\n```'),'**Intent.** Y');
 assert.equal(cleanBriefing('\x1b[1mBold\x1b[0m text\x0c with\r\nCRLF'),'Bold text with\nCRLF');
 const long=cleanBriefing(('Paragraph '.repeat(50)+'\n\n').repeat(400));
 assert.ok(Buffer.byteLength(long)<=120000);assert.match(long,/shortened by Rift/);
 assert.throws(()=>cleanBriefing('  \n\x01 '),/empty briefing/);
});

test('provider output survives notices around JSON and reports why a run failed',()=>{
 const ok=JSON.stringify({type:'result',subtype:'success',is_error:false,result:'Briefing'});
 assert.equal(decodeProviderOutput('claude',ok),'Briefing');
 assert.equal(decodeProviderOutput('claude',`Update available: 2.2.0\n${ok}\n`),'Briefing');
 // A denied tool attempt does not discard a successful answer.
 assert.equal(decodeProviderOutput('claude',JSON.stringify({type:'result',subtype:'success',result:'Done',permission_denials:[{tool_name:'Bash'}]})),'Done');
 assert.throws(()=>decodeProviderOutput('claude',JSON.stringify({type:'result',subtype:'error_max_turns',is_error:true})),/allowed steps/);
 assert.throws(()=>decodeProviderOutput('claude',JSON.stringify({type:'result',subtype:'success',is_error:true,result:'Credit balance is too low'})),/Credit balance is too low/);
 assert.throws(()=>decodeProviderOutput('claude','not json'),/no readable result/);
 const codex=['warning: something',JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'draft'}}),JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'final'}}),JSON.stringify({type:'turn.completed'})].join('\n');
 assert.equal(decodeProviderOutput('codex',codex),'final');
 assert.throws(()=>decodeProviderOutput('codex',JSON.stringify({type:'turn.failed',error:{message:'usage limit reached'}})),/has reached a usage limit/);
 const opencode=[{type:'text',part:{text:'Let me look.'}},{type:'tool_use',part:{state:{status:'error'}}},{type:'text',part:{text:'**Intent.** Z'}},{type:'step_finish',part:{reason:'stop'}}].map(e=>JSON.stringify(e)).join('\n');
 assert.equal(decodeProviderOutput('opencode',opencode),'**Intent.** Z');
});

test('newer releases in the reviewed major are accepted; older or next-major are not',()=>{
 assert.equal(supportedProviderVersion('codex','0.175.0'),true);
 assert.equal(supportedProviderVersion('codex','0.180.2'),true);
 assert.equal(supportedProviderVersion('codex','0.174.9'),false);
 assert.equal(supportedProviderVersion('codex','1.0.0'),false);
 assert.equal(supportedProviderVersion('opencode','2.5.0'),true);
 assert.equal(supportedProviderVersion('opencode','2.2.7'),false);
});

test('a running analysis keeps its service across working-tree refreshes, not across repository changes',async()=>{
 let binding:ContextBinding={key:'k',epoch:'e1',lifetime:'l1',snapshot:{} as ContextBinding['snapshot']};
 let busy=true,created=0,disposed=0;
 const manager=new GenerationManager({getBinding:()=>binding,create:async()=>{created++;return {busy:()=>busy,dispose:async()=>{disposed++;}} as unknown as NativeGenerationService;}});
 const first=await manager.current();assert.equal(created,1);
 binding={...binding,epoch:'e2'};
 assert.equal(await manager.current(),first,'refresh during a run keeps the service');
 assert.equal(await manager.existing(),first,'progress stays available');
 assert.equal(disposed,0);
 busy=false;
 const second=await manager.current();assert.notEqual(second,first,'idle service is rebuilt for the new snapshot');assert.equal(disposed,1);
 busy=true;binding={...binding,epoch:'e3',lifetime:'l2'};
 const third=await manager.current();assert.notEqual(third,second,'a comparison or repository change still replaces a busy service');assert.equal(disposed,2);
});
