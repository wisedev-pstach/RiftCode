import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,mkdir} from 'node:fs/promises';
import path from 'node:path';
import fsPromises from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {createRemoteDriver} from '../src/main/remote-context/driver';
import {oauthOwner} from '../src/main/remote-context/oauth';
import {schemaCall,parseSource} from '../src/main/remote-context/read-plan';
import {normalize} from '../src/main/remote-context/normalize';
import {reviewfixFixture,currentTools} from './fixtures/reviewfix-current-mcp';
const signal=()=>new AbortController().signal;
test('S1 removed or disabled selected-config keys retire old retrieval generations',async()=>{
 const dir=await mkdtemp(path.join(process.env.TMPDIR!,'reviewfix-removed-')),config=path.join(dir,'config'),d=await createRemoteDriver(options(dir,config));
 try{await writeFile(config,JSON.stringify({mcpServers:{first:{type:'http',url:'https://a.example/mcp'},second:{type:'http',url:'https://b.example/mcp'}}}));const imported=await d.importConnections('claude',signal());assert.equal(imported.length,2);
 await writeFile(config,JSON.stringify({mcpServers:{second:{type:'http',url:'https://b.example/mcp',disabled:true}}}));assert.deepEqual(await d.importConnections('claude',signal()),[]);assert.deepEqual(await d.describe(),[]);
 }finally{await d.dispose();await rm(dir,{recursive:true,force:true});}
});
test('S1 failed replacement write never exposes new generation or deletes old credentials/session',async(t)=>{
 const dir=await mkdtemp(path.join(process.env.TMPDIR!,'reviewfix-write-')),f=await reviewfixFixture(),config=path.join(dir,'config');
 const opts={...options(dir,config),testNetwork:f.network,async openAuthorization(value:string){const u=new URL(value),cb=new URL(u.searchParams.get('redirect_uri')!);cb.searchParams.set('state',u.searchParams.get('state')!);cb.searchParams.set('code','fixture-code');await fetch(cb);}};
 const d=await createRemoteDriver(opts);const write=(host:string)=>writeFile(config,JSON.stringify({mcpServers:{same:{type:'http',url:`https://${host}.example/mcp`}}}));
 let release!:()=>void;let entered!:()=>void;const ready=new Promise<void>(r=>entered=r),blocked=new Promise<void>(r=>release=r);
 try{await write('a');const [a]=await d.importConnections('claude',signal());await d.authorize(a.id,signal());const store=path.join(opts.userData,'remote-context-connections.json'),token=path.join(opts.userData,`remote-context-oauth-${a.id}.json`),before=await readFile(store,'utf8'),secret=await readFile(token,'utf8');
 const rename=fsPromises.rename;t.mock.method(fsPromises,'rename',async(from:any,to:any)=>{if(to===store){entered();await blocked;throw Object.assign(Error('fixture write failed'),{code:'EIO'});}return rename(from,to);});syncBuiltinESMExports();
 await write('b');const pending=d.importConnections('claude',signal());const rejected=assert.rejects(pending,{code:'unavailable'});await ready;assert.deepEqual((await d.describe()).map(c=>c.id),[a.id]);release();await rejected;t.mock.restoreAll();syncBuiltinESMExports();
 assert.equal(await readFile(store,'utf8'),before);assert.equal(await readFile(token,'utf8'),secret);assert.equal((await d.describe())[0].status,'connected');await write('a');assert.match((await d.fetch(a.id,'https://example.atlassian.net/wiki/pages/123',signal())).body,/Retained text/);
 }finally{release?.();t.mock.restoreAll();syncBuiltinESMExports();await d.dispose();await f.close();await rm(dir,{recursive:true,force:true});}
});
test('S1 endpoint replacement retires actual bearer session before new connect and never migrates token',async()=>{
 const dir=await mkdtemp(path.join(process.env.TMPDIR!,'reviewfix-rebind-')),f=await reviewfixFixture(),config=path.join(dir,'config');
 const opts={...options(dir,config),testNetwork:f.network,async openAuthorization(value:string){const u=new URL(value),cb=new URL(u.searchParams.get('redirect_uri')!);cb.searchParams.set('state',u.searchParams.get('state')!);cb.searchParams.set('code','fixture-code');await fetch(cb);}};
 const d=await createRemoteDriver(opts);const write=(host:string)=>writeFile(config,JSON.stringify({mcpServers:{same:{type:'http',url:`https://${host}.example/mcp`}}}));
 try{await write('a');const [a]=await d.importConnections('claude',signal());await d.authorize(a.id,signal());assert.ok(f.traffic.some(t=>t.origin==='https://a.example'&&t.credential==='Bearer reviewfix-token-A'));
 await write('b');const [b]=await d.importConnections('claude',signal());assert.notEqual(a.id,b.id);await assert.rejects(readFile(path.join(opts.userData,`remote-context-oauth-${a.id}.json`)),{code:'ENOENT'});await d.connect(b.id,signal());assert.ok(f.traffic.some(t=>t.origin==='https://b.example'));assert.ok(!f.traffic.some(t=>t.origin==='https://b.example'&&t.credential));
 }finally{await d.dispose();await f.close();await rm(dir,{recursive:true,force:true});}
});
test('L5 documented visualstudio work-item alias accepts only canonical same org/item identity',()=>{
 const source=parseSource('https://org.visualstudio.com/project/_workitems/edit/12');
 const document=(url:string,id:any=12)=>normalize({content:[],structuredContent:{id,url,fields:{'System.Title':'Title','System.Description':'Body'}}} as any,source);
 assert.equal(document('https://dev.azure.com/org/_apis/wit/workItems/12').body,'System.Description: Body');
 assert.equal(document('https://dev.azure.com/org/project/_workitems/edit/12').title,'Title');
 for(const u of ['https://dev.azure.com/other/_apis/wit/workItems/12','https://other.visualstudio.com/_apis/wit/workItems/12','https://org.visualstudio.com.evil.invalid/_apis/wit/workItems/12','https://dev.azure.com/org/_apis/wit/workItems/13','https://dev.azure.com/org/other/_workitems/edit/12','https://dev.azure.com/org/_apis/git/repositories/12'])assert.throws(()=>document(u),{code:'unsupported'});
 assert.throws(()=>document('https://dev.azure.com/org/_apis/wit/workItems/12',13),{code:'unsupported'});
});
test('L3 acceptance criteria and relevant work-item fields are retained, excluded custom content is partial',()=>{
 const s=parseSource('https://dev.azure.com/org/project/_workitems/edit/12');
 const document=(fields:any)=>normalize({content:[],structuredContent:{id:12,fields}} as any,s);
 const criteria=document({'System.Title':'Title','Microsoft.VSTS.Common.AcceptanceCriteria':'<p>Required condition</p>'});assert.match(criteria.body,/Required condition/);assert.equal(criteria.partial,false);
 const both=document({'System.Title':'Title','System.Description':'Description','Microsoft.VSTS.Common.AcceptanceCriteria':'Criteria','Microsoft.VSTS.Common.Risk':'Risk text','Custom.Specification':'Unknown required specification'});
 assert.match(both.body,/Description/);assert.match(both.body,/Criteria/);assert.match(both.body,/Risk text/);assert.equal(both.partial,true);assert.match(both.body,/omitted/i);
});
test('L3 current direct Confluence tool transport retains body and reports lostFeatures as partial',async()=>{
 const dir=await mkdtemp(path.join(process.env.TMPDIR!,'reviewfix-current-')),f=await reviewfixFixture();const d=await createRemoteDriver({...options(dir,''),testNetwork:f.network});
 try{const c=await d.addHttpConnection('Current direct fixture','https://a.example/mcp',signal());await d.connect(c.id,signal());const doc=await d.fetch(c.id,'https://example.atlassian.net/wiki/pages/123',signal());assert.match(doc.body,/Retained text/);assert.equal(doc.partial,true);assert.match(doc.body,/omitted|loss|incomplete/i);assert.deepEqual(f.calls.filter(m=>m.method==='tools/call').map(m=>m.params),[{name:'getAccessibleAtlassianResources',arguments:{}},{name:'getConfluenceContent',arguments:{cloudId:'cloud',content_id:'123',content_format:'markdown',detail:'full'}}]);}finally{await d.dispose();await f.close();await rm(dir,{recursive:true,force:true});}
});
test('L2 closed schema rejects property logic, defaults, selectors, duplicates and violated constraints',()=>{
 const args={cloudId:'cloud',pageId:'123',contentFormat:'markdown'};
 const base={type:'object',properties:{cloudId:{type:'string'},pageId:{type:'string'},contentFormat:{type:'string'}}};
 const rejects=(s:any,tools?:any[])=>assert.throws(()=>schemaCall(tools??[{name:'getConfluencePage',inputSchema:s}] as any,'getConfluencePage',args),{code:'unsupported'});
 for(const extra of [{not:{const:'123'}},{if:{const:'123'},then:{const:'4'}},{default:'delete'},{pattern:'^x$'},{minLength:4},{minLength:-1},{maxLength:1},{enum:['123','123']},{format:'unknown'},{type:['string','null']}])rejects({...base,properties:{...base.properties,pageId:{type:'string',...extra}}});
 rejects({...base,properties:{...base.properties,operation:{type:'string',default:'delete'}}});
 rejects({...base,properties:{...base.properties,operation:{type:'string'}}});
 rejects({...base,required:['pageId','pageId']});
 rejects(base,[{name:'getConfluencePage',inputSchema:base},{name:'getConfluencePage',inputSchema:base}]);
 assert.deepEqual(schemaCall([{name:'getConfluencePage',inputSchema:{...base,properties:{...base.properties,pageId:{type:'string',pattern:'^[0-9]+$',minLength:1,maxLength:15}}}}] as any,'getConfluencePage',args).arguments,args);
 assert.throws(()=>schemaCall([{name:'wit_work_item',inputSchema:{type:'object',properties:{action:{type:'string'},id:{type:'number',minimum:20},project:{type:'string'}}}}] as any,'wit_work_item',{action:'get',id:12,project:'p'}),{code:'unsupported'});
});
test('S2 invalid Unicode/percent callback returns 400 and valid state still authorizes',async()=>{
 const dir=await mkdtemp(path.join(process.env.TMPDIR!,'reviewfix-callback-')),f=await reviewfixFixture();let attempts=0;
 const opts={...options(dir,''),async openAuthorization(value:string){const u=new URL(value),cb=new URL(u.searchParams.get('redirect_uri')!);cb.searchParams.set('code','fixture-code');
 for(const bad of ['é'.repeat(43),'x'.repeat(43),'%ZZ','%C3%28']){cb.searchParams.set('state',bad);const target=bad.startsWith('%')?cb.href.replace(encodeURIComponent(bad),bad):cb.href;assert.equal((await fetch(target)).status,400);attempts++;}
 cb.searchParams.set('state',u.searchParams.get('state')!);assert.equal((await fetch(cb)).status,200);
 }};
 try{const o=await oauthOwner('callback',opts,'https://a.example/mcp');await o.authorize('https://a.example/mcp',signal(),()=>{},f.network);assert.equal(attempts,4);assert.equal((await o.provider.tokens())?.access_token,'reviewfix-token-A');}finally{await f.close();await rm(dir,{recursive:true,force:true});}
});
const box={available:()=>true,encrypt:(s:string)=>Buffer.from(s),decrypt:(b:Buffer)=>b.toString()};
const options=(dir:string,config:string)=>({userData:path.join(dir,'state'),chooseConfigFile:async()=>config,confirmStart:async()=>true,isCurrent:()=>true,secretBox:box,async openAuthorization(){throw Error('unexpected browser');}});
test('S1 immutable connection generations survive reimports/restarts and forget never reuses IDs',async()=>{
 const dir=await mkdtemp(path.join(process.env.TMPDIR!,'reviewfix-identity-')),config=path.join(dir,'config');const opts=options(dir,config);let d=await createRemoteDriver(opts);
 const write=(value:string)=>writeFile(config,JSON.stringify({mcpServers:{same:{type:'http',url:'https://fixture.example/mcp',headers:{'X-Fixture-Identity':value}}}}));
 try{await write('A');const [a]=await d.importConnections('claude',signal());const [same]=await d.importConnections('claude',signal());assert.equal(same.id,a.id);
 await write('B');const [b]=await d.importConnections('claude',signal());assert.notEqual(b.id,a.id);assert.deepEqual((await d.describe()).map(c=>c.id),[b.id]);await assert.rejects(d.connect(a.id,signal()),{code:'invalid'});
 await d.dispose();d=await createRemoteDriver(opts);assert.equal((await d.describe())[0].id,b.id);await d.forget(b.id,signal());const [c]=await d.importConnections('claude',signal());assert.notEqual(c.id,b.id);assert.notEqual(c.id,a.id);
 }finally{await d.dispose();await rm(dir,{recursive:true,force:true});}
});
test('S1 OAuth credentials are resource-bound on disk and in memory, unbound legacy stores are ignored',async()=>{
 const dir=await mkdtemp(path.join(process.env.TMPDIR!,'reviewfix-oauth-'));const opts={...options(dir,''),userData:dir};
 try{
 const a=await (oauthOwner as any)('fixture',opts,'https://a.example/mcp');await a.provider.saveClientInformation({client_id:'A'});await a.provider.saveTokens({access_token:'TOKEN_A',token_type:'Bearer'});
 const same=await (oauthOwner as any)('fixture',opts,'https://a.example/mcp');assert.equal((await same.provider.tokens()).access_token,'TOKEN_A');
 const b=await (oauthOwner as any)('fixture',opts,'https://b.example/mcp');assert.equal(await b.provider.tokens(),undefined);assert.equal(await b.provider.clientInformation(),undefined);assert.equal(await b.provider.discoveryState(),undefined);
 const legacy=path.join(dir,'remote-context-oauth-legacy.json');await writeFile(legacy,JSON.stringify({encrypted:box.encrypt(JSON.stringify({tokens:{access_token:'LEGACY'},client:{client_id:'OLD'}})).toString('base64')}));
 const unbound=await (oauthOwner as any)('legacy',opts,'https://a.example/mcp');assert.equal(await unbound.provider.tokens(),undefined);assert.equal(await unbound.provider.clientInformation(),undefined);
 await assert.rejects(a.authorize('https://b.example/mcp',signal(),()=>{}),{code:'unsupported'});assert.equal((await a.provider.tokens()).access_token,'TOKEN_A');
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('L2 actual official wiki catalog allows known optional fields without forwarding defaults',async()=>{
 const tool=JSON.parse(await readFile(path.resolve('tests/fixtures/reviewfix-official-wiki-schema.json'),'utf8'));
 const args={action:'get_page_content',url:'https://dev.azure.com/org/project/_wiki/wikis/wiki/12'};
 assert.deepEqual(schemaCall([tool],'wiki',args),{name:'wiki',arguments:args});
 for(const p of [{...tool.inputSchema.properties.top,default:21},{...tool.inputSchema.properties.top,not:{const:20}}]){
  const bad=structuredClone(tool);bad.inputSchema.properties.top=p;assert.throws(()=>schemaCall([bad],'wiki',args),{code:'unsupported'});
 }
});
test('L2 official work-item optional read fields and list-only defaults remain closed',()=>{
 // Source-derived properties from pinned reviewfix-official-work-items.ts.txt.
 // asOf dateInputSchema dependency is intentionally not invented here.
 const properties:any={action:{type:'string',enum:['get','get_batch','list_comments','my','list_revisions','list_for_iteration','list_for_artifact','get_type']},project:{type:'string'},id:{type:'number',minimum:1},ids:{type:'array',items:{type:'number',minimum:1}},artifactUris:{type:'array',items:{type:'string',minLength:1},minItems:1},workItemId:{type:'number',minimum:1},fields:{type:'array',items:{type:'string'}},expand:{type:'string',enum:['None','Fields','Relations','Links','All']},top:{type:'number'},continuationToken:{type:'string'},includeCompleted:{type:'boolean',default:false},type:{type:'string',enum:['assignedtome','myactivity']},skip:{type:'number'},team:{type:'string'},iterationId:{type:'string'},workItemType:{type:'string'}};
 const tool:any={name:'wit_work_item',inputSchema:{type:'object',properties,required:['action']}},args={action:'get',project:'p',id:12};
 assert.deepEqual(schemaCall([tool],'wit_work_item',args).arguments,args);
 for(const [key,value] of Object.entries({ids:{type:'array',items:{type:'number',not:{const:1}}},includeCompleted:{type:'boolean',default:true},fields:{type:'array',items:{type:'string'},contains:{const:'operation'}}})){
  const bad=structuredClone(tool);bad.inputSchema.properties[key]=value;assert.throws(()=>schemaCall([bad],'wit_work_item',args),{code:'unsupported'});
 }
});
for(const provider of ['claude','codex','opencode'] as const)test(`S1 ${provider} changed environment generation reconnects only under a new opaque ID`,async()=>{
 const dir=await mkdtemp(path.join(process.env.TMPDIR!,'reviewfix-generation-')),config=path.join(dir,'config'),d=await createRemoteDriver(options(dir,config));
 const fixture=path.resolve('tests/fixtures/remote-mcp-stdio.cjs');
 const write=(identity:string)=>writeFile(config,provider==='codex'?`[mcp_servers.fixture]
command = ${JSON.stringify(process.execPath)}
args = [${JSON.stringify(fixture)}]
[mcp_servers.fixture.env]
FIXTURE_ACCOUNT = "${identity}"
`:JSON.stringify(provider==='claude'?{mcpServers:{fixture:{command:process.execPath,args:[fixture],env:{FIXTURE_ACCOUNT:identity}}}}:{mcp:{fixture:{type:'local',command:[process.execPath,fixture],environment:{FIXTURE_ACCOUNT:identity}}}}));
 try{await write('A');const [a]=await d.importConnections(provider,signal());await d.connect(a.id,signal());assert.match((await d.fetch(a.id,'https://example.atlassian.net/wiki/pages/123',signal())).body,/Body Page X/);
 await write('B');const [b]=await d.importConnections(provider,signal());assert.notEqual(a.id,b.id);assert.equal(b.status,'disconnected');await assert.rejects(d.fetch(a.id,'https://example.atlassian.net/wiki/pages/123',signal()),{code:'invalid'});
 await d.connect(b.id,signal());assert.match((await d.fetch(b.id,'https://example.atlassian.net/wiki/pages/123',signal())).body,/Body Page X/);
 }finally{await d.dispose();await rm(dir,{recursive:true,force:true});}
});
test('S1 forgotten OAuth owner revokes discovery/verifier and rejects late credential publication',async()=>{
 const dir=await mkdtemp(path.join(process.env.TMPDIR!,'reviewfix-revocation-')),opts={...options(dir,''),userData:dir};
 try{const o=await oauthOwner('revoked',opts,'https://a.example/mcp');await o.provider.saveTokens!({access_token:'old',token_type:'Bearer'});await o.provider.saveCodeVerifier!('old-verifier');await o.provider.saveDiscoveryState!({fixture:'old-discovery'} as any);
 await o.forget();assert.equal(await o.provider.tokens(),undefined);assert.equal(await o.provider.discoveryState!(),undefined);assert.equal(await o.provider.codeVerifier(),'');
 await assert.rejects(async()=>o.provider.saveTokens!({access_token:'late',token_type:'Bearer'}),{code:'auth-required'});await assert.rejects(readFile(path.join(dir,'remote-context-oauth-revoked.json')),{code:'ENOENT'});
 }finally{await rm(dir,{recursive:true,force:true});}
});
