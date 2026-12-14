import {test} from 'node:test';
import assert from 'node:assert/strict';
import {observeTaskProvider,TaskActivityLog} from '../src/main/factory/task-activity';

const line=(event:object):Buffer=>Buffer.from(JSON.stringify(event)+'\n');

test('Codex activity follows a live command and reports workspace file changes without raw output',()=>{
 const log=new TaskActivityLog();
 const observer=observeTaskProvider('codex','/repo',log);
 const item={id:'command',type:'command_execution',command:'/bin/zsh -lc "rg private-token"'};
 const command=line({type:'item.started',item});
 observer.push(command.subarray(0,21));
 assert.deepEqual(log.view(),[]);
 observer.push(command.subarray(21));
 assert.deepEqual(log.view(),[{id:1,label:'Run command',detail:'rg',status:'running'}]);
 observer.push(line({type:'item.completed',item:{...item,exit_code:1,aggregated_output:'private-output'}}));
 observer.push(line({type:'item.started',item:{id:'edit',type:'file_change'}}));
 const edit=line({type:'item.completed',item:{id:'edit',type:'file_change',changes:[{path:'/repo/src/café.ts'}]}});
 const split=edit.indexOf(Buffer.from('é'))+1;
 observer.push(edit.subarray(0,split));
 observer.push(edit.subarray(split,edit.length-1));
 observer.close();
 assert.deepEqual(log.view(),[
  {id:1,label:'Run command',detail:'rg · no matches',status:'done'},
  {id:2,label:'Edit files',detail:'src/café.ts',status:'done'},
 ]);
});

test('Claude activity settles tools and omits text, external paths and file contents',()=>{
 const log=new TaskActivityLog();
 const observer=observeTaskProvider('claude','/repo',log);
 observer.push(line({type:'assistant',message:{content:[
  {type:'thinking',thinking:'private reasoning'},
  {type:'text',text:'private reply'},
  {type:'tool_use',id:'read',name:'Read',input:{file_path:'/repo/src/report.ts'}},
  {type:'tool_use',id:'edit',name:'Edit',input:{file_path:'/other/private.md',new_string:'private text'}},
 ]}}));
 observer.push(line({type:'user',message:{content:[{type:'tool_result',tool_use_id:'read',content:'private source'}]}}));
 observer.push(line({type:'result',permission_denials:[{tool_use_id:'edit'}]}));
 observer.close();
 assert.deepEqual(log.view(),[
  {id:1,label:'Read file',detail:'src/report.ts',status:'done'},
  {id:2,label:'Edit files',detail:undefined,status:'failed'},
 ]);
});

test('activity retains recent entries and closes unfinished tools without marking them done',()=>{
 const log=new TaskActivityLog();
 const observer=observeTaskProvider('opencode','/repo',log);
 for(let i=0;i<80;i++)observer.push(line({type:'tool_use',part:{id:String(i),tool:'bash',state:{status:'running',input:{command:'git status'}}}}));
 observer.close();
 const entries=log.view();
 assert.equal(entries.length,40);
 assert.equal(entries[0].id,41);
 assert.equal(entries.at(-1)?.id,80);
 assert.ok(entries.every(entry=>entry.status==='stopped'&&entry.detail==='git'));
});
