import {test} from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {recentClaudeConversation} from '../src/main/context-generation/conversation';

test('recreate reads only user prompts and agent text from the newest conversation of this repository',async()=>{
 const base=await mkdtemp(join(tmpdir(),'rift-convo-'));
 try{
  const root='/work/My Repo';const dir=join(base,'projects',root.replace(/[^a-zA-Z0-9]/g,'-'));await mkdir(dir,{recursive:true});
  const line=(v:unknown)=>JSON.stringify(v);
  await writeFile(join(dir,'old.jsonl'),line({type:'user',message:{content:'OLD SESSION'}}));
  await new Promise(r=>setTimeout(r,20));
  await writeFile(join(dir,'new.jsonl'),[
   line({type:'user',message:{content:'Rename the service'}}),
   line({type:'assistant',message:{content:[{type:'text',text:'Renamed BusinessService.'},{type:'tool_use',name:'Edit',input:{secret:'TOOL_INPUT'}}]}}),
   line({type:'user',message:{content:[{type:'tool_result',content:'TOOL_OUTPUT'}]}}),
   line({type:'user',isMeta:true,message:{content:'META'}}),
   line({type:'user',message:{content:'<system-reminder>HIDDEN</system-reminder>'}}),
   'not json'
  ].join('\n'));
  const text=await recentClaudeConversation(root,{HOME:'/nowhere',CLAUDE_CONFIG_DIR:base});
  assert.equal(text,'USER: Rename the service\nAGENT: Renamed BusinessService.');
  assert.equal(await recentClaudeConversation('/other',{CLAUDE_CONFIG_DIR:base}),null);
 }finally{await rm(base,{recursive:true,force:true});}
});
