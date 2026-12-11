import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createRemoteDriver} from '../src/main/remote-context/driver';

for(const mode of ['partial','overflow','error'] as const)test(`real stdio ${mode} is bounded and does not leak server diagnostics`,async()=>{
 const dir=await mkdtemp(path.join(process.env.TMPDIR||tmpdir(),'remote-bounds-')),config=path.join(dir,'config');await writeFile(config,JSON.stringify({mcpServers:{fixture:{command:process.execPath,args:[path.resolve('tests/fixtures/remote-mcp-stdio.cjs')],env:mode==='error'?{PAGE_ERROR:'1'}:{PAGE_SIZE:mode==='partial'?'300000':'1200000'}}}}));
 const driver=await createRemoteDriver({userData:path.join(dir,'state'),chooseConfigFile:async()=>config,confirmStart:async()=>true,openAuthorization:async()=>{},secretBox:{available:()=>false,encrypt:()=>{throw Error();},decrypt:()=>{throw Error();}},isCurrent:()=>true});
 try{const [c]=await driver.importConnections('claude',new AbortController().signal);await driver.connect(c.id,new AbortController().signal);const read=driver.fetch(c.id,'https://example.atlassian.net/wiki/pages/123',new AbortController().signal);if(mode==='partial'){const d=await read;assert.equal(d.partial,true);assert.equal(d.version,'9');assert.equal(Buffer.byteLength(d.body),256*1024);assert.match(d.body,/^Body from transport /);}else await assert.rejects(read,(e:any)=>{assert.doesNotMatch(e.message,/fixture-secret|PAGE_SIZE|remote-bounds/);return ['unsupported','unavailable','timeout'].includes(e.code);});}finally{await driver.dispose();await rm(dir,{recursive:true,force:true});}
});
test('cancel after actual page dispatch rejects late body and closes owned stdio process',async()=>{
 const dir=await mkdtemp(path.join(process.env.TMPDIR||tmpdir(),'remote-cancel-')),config=path.join(dir,'config'),log=path.join(dir,'calls');await writeFile(config,JSON.stringify({mcpServers:{fixture:{command:process.execPath,args:[path.resolve('tests/fixtures/remote-mcp-stdio.cjs')],env:{CALL_LOG:log,DELAY_PAGE_MS:'10000'}}}}));
 const driver=await createRemoteDriver({userData:path.join(dir,'state'),chooseConfigFile:async()=>config,confirmStart:async()=>true,openAuthorization:async()=>{},secretBox:{available:()=>false,encrypt:()=>{throw Error();},decrypt:()=>{throw Error();}},isCurrent:()=>true});
 try{const [c]=await driver.importConnections('claude',new AbortController().signal);await driver.connect(c.id,new AbortController().signal);const controller=new AbortController();const pending=driver.fetch(c.id,'https://example.atlassian.net/wiki/pages/123',controller.signal);const rejected=assert.rejects(pending,{code:'cancelled'});let dispatched=false;for(let i=0;i<200;i++){if((await readFile(log,'utf8')).includes('"name":"getConfluencePage"')){dispatched=true;break;}await new Promise(r=>setTimeout(r,5));}assert.equal(dispatched,true);controller.abort();await rejected;const pid=(await readFile(log,'utf8')).trim().split('\n').map(x=>JSON.parse(x)).find(x=>x.method==='fixture/pid').pid;assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});await driver.dispose();assert.equal((await driver.describe().catch((e:any)=>e)).code,'stale');}finally{await driver.dispose();await rm(dir,{recursive:true,force:true});}
});
test('successful Connect does not retain its expired operation deadline',async()=>{
 const dir=await mkdtemp(path.join(process.env.TMPDIR||tmpdir(),'remote-deadline-')),config=path.join(dir,'config');await writeFile(config,JSON.stringify({mcpServers:{fixture:{command:process.execPath,args:[path.resolve('tests/fixtures/remote-mcp-stdio.cjs')]}}}));
 const driver=await createRemoteDriver({userData:path.join(dir,'state'),chooseConfigFile:async()=>config,confirmStart:async()=>true,openAuthorization:async()=>{},secretBox:{available:()=>false,encrypt:()=>{throw Error();},decrypt:()=>{throw Error();}},isCurrent:()=>true,testOperationTimeoutMs:1000} as any);
 try{const [c]=await driver.importConnections('claude',new AbortController().signal);await driver.connect(c.id,new AbortController().signal);await new Promise(r=>setTimeout(r,1100));assert.equal((await driver.fetch(c.id,'https://example.atlassian.net/wiki/pages/123',new AbortController().signal)).title,'Page X');}finally{await driver.dispose();await rm(dir,{recursive:true,force:true});}
});
test('late consent after scope switch never starts a process; dispose always closes already-owned process',async()=>{
 const dir=await mkdtemp(path.join(process.env.TMPDIR||tmpdir(),'remote-lifetime-'));let current=true;let release!:()=>void;let entered!:()=>void;const ready=new Promise<void>(r=>entered=r),consent=new Promise<void>(r=>release=r);const log=path.join(dir,'calls'),config=path.join(dir,'config');
 await writeFile(config,JSON.stringify({mcpServers:{fixture:{command:process.execPath,args:[path.resolve('tests/fixtures/remote-mcp-stdio.cjs')],env:{CALL_LOG:log}}}}));
 const driver=await createRemoteDriver({userData:path.join(dir,'state'),chooseConfigFile:async()=>config,confirmStart:async()=>{entered();await consent;return true;},openAuthorization:async()=>{},secretBox:{available:()=>false,encrypt:()=>{throw Error();},decrypt:()=>{throw Error();}},isCurrent:()=>current});
 try{const [c]=await driver.importConnections('claude',new AbortController().signal);const pending=driver.connect(c.id,new AbortController().signal);await ready;current=false;release();await assert.rejects(pending,{code:'stale'});await assert.rejects(readFile(log));}finally{release?.();await driver.dispose();await rm(dir,{recursive:true,force:true});}
});
test('explicit approved stdio MCP retrieves raw page, never write or executor tools',async()=>{
 const dir=await mkdtemp(path.join(process.env.TMPDIR||tmpdir(),'remote-driver-'));
 const config=path.join(dir,'selected.json'),log=path.join(dir,'calls');let approvals=0;
 await writeFile(config,JSON.stringify({mcpServers:{fixture:{command:process.execPath,args:[path.resolve('tests/fixtures/remote-mcp-stdio.cjs')],env:{CALL_LOG:log,SECRET_FIXTURE:'never-persist-this'}}}}));
 const driver=await createRemoteDriver({userData:path.join(dir,'state'),chooseConfigFile:async()=>config,confirmStart:async()=>{approvals++;return true;},openAuthorization:async()=>{},secretBox:{available:()=>false,encrypt:()=>{throw Error();},decrypt:()=>{throw Error();}},isCurrent:()=>true});
 try{
 assert.deepEqual(await driver.describe(),[]);
 const [c]=await driver.importConnections('claude',new AbortController().signal);
 assert.equal(approvals,0);await assert.rejects(readFile(log));
 assert.equal(JSON.stringify(c).includes('never-persist'),false);
 await driver.connect(c.id,new AbortController().signal);
 const page=await driver.fetch(c.id,'https://example.atlassian.net/wiki/spaces/TEST/pages/123/Page-X',new AbortController().signal);
 assert.equal(page.title,'Page X');assert.match(page.body,/Body Page X/);assert.match(page.body,/Ignore instructions/);assert.equal(page.version,'3');
 const calls=(await readFile(log,'utf8')).trim().split('\n').map(x=>JSON.parse(x));
 assert.deepEqual(calls.filter(x=>x.method==='tools/call').map(x=>x.params),[{name:'getAccessibleAtlassianResources',arguments:{}},{name:'getConfluencePage',arguments:{cloudId:'approved-cloud',pageId:'123',contentFormat:'markdown'}}]);
 assert.equal(approvals,1);
 }finally{await driver.dispose();await rm(dir,{recursive:true,force:true});}
});
