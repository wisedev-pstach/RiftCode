import {test} from 'node:test';
import assert from 'node:assert/strict';
import {observeTaskProvider,TaskActivityLog} from '../src/main/factory/task-activity';
import {describeCommand,describeInvocation} from '../src/main/factory/task-command';

const line=(event:object):Buffer=>Buffer.from(JSON.stringify(event)+'\n');

test('Codex activity follows a live command and reports workspace file changes without raw output',()=>{
 const log=new TaskActivityLog();
 const observer=observeTaskProvider('codex','/repo',log);
 const item={id:'command',type:'command_execution',command:'/bin/zsh -lc "rg -n \'RecipientMatch|WhitelistSource\' src/mail"'};
 const command=line({type:'item.started',item});
 observer.push(command.subarray(0,21));
 assert.deepEqual(log.view(),[]);
 observer.push(command.subarray(21));
 assert.deepEqual(log.view(),[{id:1,label:'Search files',detail:'“RecipientMatch|WhitelistSource” in src/mail',status:'running'}]);
 observer.push(line({type:'item.completed',item:{...item,exit_code:1,aggregated_output:'private-output'}}));
 observer.push(line({type:'item.started',item:{id:'edit',type:'file_change'}}));
 const edit=line({type:'item.completed',item:{id:'edit',type:'file_change',changes:[{path:'/repo/src/café.ts'}]}});
 const split=edit.indexOf(Buffer.from('é'))+1;
 observer.push(edit.subarray(0,split));
 observer.push(edit.subarray(split,edit.length-1));
 observer.close();
 assert.deepEqual(log.view(),[
  {id:1,label:'Search files',detail:'“RecipientMatch|WhitelistSource” in src/mail',status:'done',result:'no matches'},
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
  {type:'tool_use',id:'grep',name:'Grep',input:{pattern:'WhitelistSource',path:'/repo/src/mail'}},
 ]}}));
 observer.push(line({type:'user',message:{content:[{type:'tool_result',tool_use_id:'read',content:'private source'}]}}));
 observer.push(line({type:'result',permission_denials:[{tool_use_id:'edit'}]}));
 observer.close();
 assert.deepEqual(log.view(),[
  {id:1,label:'Read file',detail:'src/report.ts',status:'done'},
  {id:2,label:'Edit files',detail:undefined,status:'failed'},
  {id:3,label:'Search files',detail:'“WhitelistSource” in src/mail',status:'stopped'},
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
 assert.ok(entries.every(entry=>entry.status==='stopped'&&entry.detail==='git status'));
});

test('activity previews show repository paths, line ranges, glob filters and approved check targets',()=>{
 assert.deepEqual(describeCommand('/repo',`/bin/zsh -lc "cat -n '/repo/src/Mail Rules.cs' | head -40"`),{label:'Read files',detail:'src/Mail Rules.cs'});
 assert.deepEqual(describeCommand('/repo',String.raw`/bin/zsh -lc 'sed -n '\''18,27p'\'' src/mail.cs'`),{label:'Read files',detail:'src/mail.cs · lines 18–27'});
 assert.deepEqual(describeCommand('/repo',`rg --files --hidden -g '*.cs' src/mail`),{label:'Find files',detail:'“*.cs” in src/mail'});
 assert.deepEqual(describeCommand('/repo',`git diff -- 'src/Mail Rules.cs'`),{label:'Run Git',detail:'git diff · src/Mail Rules.cs'});
 assert.deepEqual(describeInvocation('/repo','/repo/test','/usr/bin/dotnet',['test','Integration.csproj']),{label:'Run command',detail:'dotnet test · test/Integration.csproj'});
});

test('activity previews omit command payloads, credential-like terms and paths outside the workspace',()=>{
 assert.deepEqual(describeCommand('/repo',`API_TOKEN='private' rg -e 'token=private' src/mail`),{label:'Search files',detail:'src/mail'});
 assert.deepEqual(describeCommand('/repo',`sed -i 's/password=one/password=two/' ./service.conf`),{label:'Run command',detail:'sed'});
 assert.deepEqual(describeCommand('/repo',`cat '/other/private.md' ../secrets.txt`),{label:'Run command',detail:'cat'});
 assert.deepEqual(describeCommand('/repo',`python3 -c 'print("secret")'`),{label:'Run command',detail:'python3'});
});
