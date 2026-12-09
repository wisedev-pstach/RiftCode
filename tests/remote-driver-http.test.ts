import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import {createRemoteDriver} from '../src/main/remote-context/driver';
const signal=()=>new AbortController().signal;
export async function fixture(mode:'json'|'sse'|'oauth'|'ado'='json'){
 const calls:any[]=[];let ended=0;let verifier='';
 const tools:any[]=mode==='ado'?[{name:'wit_work_item',inputSchema:{type:'object',properties:{action:{type:'string',enum:['get','update']},project:{type:'string'},id:{type:'number'}},required:['action']}}]:[{name:'getAccessibleAtlassianResources',inputSchema:{type:'object',properties:{}}},{name:'getConfluencePage',inputSchema:{type:'object',properties:{cloudId:{type:'string'},pageId:{type:'string'},contentFormat:{type:'string',enum:['markdown','adf']}},required:['cloudId','pageId']}},{name:'deleteConfluencePage',inputSchema:{type:'object',properties:{}}}];
 const server=createServer(async(req,res)=>{
  let body='';for await(const b of req)body+=b;
  const url=new URL(req.url!,'https://fixture.example');
  if(url.pathname==='/.well-known/oauth-protected-resource/mcp'||url.pathname==='/.well-known/oauth-protected-resource'){res.setHeader('content-type','application/json');res.end(JSON.stringify({resource:'https://fixture.example/mcp',authorization_servers:['https://fixture.example'],scopes_supported:['read']}));return;}
  if(url.pathname==='/.well-known/oauth-authorization-server'||url.pathname==='/.well-known/openid-configuration'){res.setHeader('content-type','application/json');res.end(JSON.stringify({issuer:'https://fixture.example',authorization_endpoint:'https://fixture.example/authorize',token_endpoint:'https://fixture.example/token',registration_endpoint:'https://fixture.example/register',response_types_supported:['code'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none']}));return;}
  if(url.pathname==='/register'){res.setHeader('content-type','application/json');res.end(JSON.stringify({...JSON.parse(body),client_id:'fixture-client'}));return;}
  if(url.pathname==='/token'){const p=new URLSearchParams(body);verifier=p.get('code_verifier')??'';calls.push({token:p.toString()});res.setHeader('content-type','application/json');res.end(JSON.stringify({access_token:'fixture-secret-access',token_type:'Bearer',expires_in:3600,scope:'read'}));return;}
  if(mode==='oauth'&&req.headers.authorization!=='Bearer fixture-secret-access'){res.writeHead(401,{'www-authenticate':'Bearer resource_metadata="https://fixture.example/.well-known/oauth-protected-resource/mcp"'});res.end();return;}
  if(req.method==='DELETE'){ended++;res.writeHead(200);res.end();return;}
  if(req.method==='GET'){res.writeHead(405);res.end();return;}
  const m=JSON.parse(body);calls.push(m);
  if(m.id===undefined){res.writeHead(202);res.end();return;}
  let result:any;
  if(m.method==='initialize'){result={protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'fixture',version:'1'}};res.setHeader('mcp-session-id','fixture-session');}
  else if(m.method==='tools/list')result={tools};
  else if(m.method==='tools/call'&&m.params.name==='wit_work_item')result={content:[{type:'text',text:JSON.stringify({id:12,rev:3,fields:{'System.Title':'ADO item','System.Description':'Actual ADO fixture body'}})}]};
  else if(m.method==='tools/call'&&m.params.name==='getAccessibleAtlassianResources')result={content:[{type:'text',text:JSON.stringify([{id:'approved-cloud',url:'https://example.atlassian.net'},{id:'other-cloud',url:'https://x.atlassian.net'}])}]};
  else if(m.method==='tools/call')result={content:[{type:'text',text:JSON.stringify({id:'123',title:'HTTP page',content:'Real fixture body. ![remote](https://bad.invalid/img)',version:{number:4}})}]};
  else {res.writeHead(400);res.end();return;}
  const message=JSON.stringify({jsonrpc:'2.0',id:m.id,result});
  res.setHeader('content-type',mode==='sse'?'text/event-stream':'application/json');res.end(mode==='sse'?`event: message\ndata: ${message}\n\n`:message);
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const port=(server.address() as any).port;
 const network:typeof fetch=async(input,init)=>{const u=new URL(input instanceof Request?input.url:String(input));assert.equal(u.origin,mode==='ado'?'https://mcp.dev.azure.com':'https://fixture.example');return fetch(`http://127.0.0.1:${port}${u.pathname}${u.search}`,init);};
 return {calls,network,get ended(){return ended;},get verifier(){return verifier;},close:()=>new Promise<void>(r=>server.close(()=>r()))};
}
test('OAuth rejects wrong state, encrypts only Rift-owned tokens and reconnects without a browser',async()=>{
 const f=await fixture('oauth'),dir=await mkdtemp(path.join(process.env.TMPDIR!,'remote-encrypted-'));const {randomBytes,createCipheriv,createDecipheriv}=await import('node:crypto');const {readFile,readdir,stat}=await import('node:fs/promises');const key=randomBytes(32);let opened=0;
 const box={available:()=>true,encrypt:(text:string)=>{const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);const data=Buffer.concat([c.update(text,'utf8'),c.final()]);return Buffer.concat([iv,c.getAuthTag(),data]);},decrypt:(b:Buffer)=>{const d=createDecipheriv('aes-256-gcm',key,b.subarray(0,12));d.setAuthTag(b.subarray(12,28));return Buffer.concat([d.update(b.subarray(28)),d.final()]).toString('utf8');}};
 const options={userData:dir,chooseConfigFile:async()=>null,confirmStart:async()=>true,openAuthorization:async(value:string)=>{opened++;const u=new URL(value),cb=new URL(u.searchParams.get('redirect_uri')!);cb.searchParams.set('state','invalid');cb.searchParams.set('code','fixture-code');assert.equal((await fetch(cb)).status,400);cb.searchParams.set('state',u.searchParams.get('state')!);assert.equal((await fetch(cb)).status,200);},secretBox:box,isCurrent:()=>true,testNetwork:f.network};let driver=await createRemoteDriver(options);
 try{const c=await driver.addHttpConnection('Encrypted fixture','https://fixture.example/mcp',signal());await driver.authorize(c.id,signal());const tokenFile=(await readdir(dir)).find(p=>p.startsWith('remote-context-oauth-'))!;assert.ok(tokenFile);assert.doesNotMatch(await readFile(path.join(dir,tokenFile),'utf8'),/fixture-secret-access|fixture-client|access_token/);assert.equal((await stat(path.join(dir,tokenFile))).mode&0o777,0o600);await driver.dispose();driver=await createRemoteDriver(options);const before=f.calls.length;await driver.describe();assert.equal(f.calls.length,before);await driver.connect(c.id,signal());assert.equal(opened,1);await driver.forget(c.id,signal());await assert.rejects(readFile(path.join(dir,tokenFile)),{code:'ENOENT'});}finally{await driver.dispose();await f.close();await rm(dir,{recursive:true,force:true});}
});
test('HTTP 401 reports auth-required status without browser authorization during Connect',async()=>{
 const f=await fixture('oauth'),dir=await mkdtemp(path.join(process.env.TMPDIR!,'remote-status-'));let opened=0;
 const driver=await createRemoteDriver({userData:dir,chooseConfigFile:async()=>null,confirmStart:async()=>true,openAuthorization:async()=>{opened++;},secretBox:{available:()=>false,encrypt:()=>{throw Error();},decrypt:()=>{throw Error();}},isCurrent:()=>true,testNetwork:f.network} as any);
 try{const c=await driver.addHttpConnection('HTTP','https://fixture.example/mcp',signal());await assert.rejects(driver.connect(c.id,signal()),{code:'auth-required'});assert.equal((await driver.describe())[0].status,'auth-required');assert.equal(opened,0);}finally{await driver.dispose();await f.close();await rm(dir,{recursive:true,force:true});}
});
test('Azure MCP connection organization must match source before tool dispatch',async()=>{
 const f=await fixture('ado'),dir=await mkdtemp(path.join(process.env.TMPDIR!,'remote-ado-mcp-'));
 const driver=await createRemoteDriver({userData:dir,chooseConfigFile:async()=>null,confirmStart:async()=>true,openAuthorization:async()=>{},secretBox:{available:()=>false,encrypt:()=>{throw Error();},decrypt:()=>{throw Error();}},isCurrent:()=>true,testNetwork:f.network} as any);
 try{const c=await driver.addHttpConnection('ADO','https://mcp.dev.azure.com/org',signal());await driver.connect(c.id,signal());await assert.rejects(driver.fetch(c.id,'https://dev.azure.com/other/project/_workitems/edit/12',signal()),{code:'unsupported'});assert.equal(f.calls.filter(c=>c.method==='tools/call').length,0);await driver.connect(c.id,signal());const d=await driver.fetch(c.id,'https://dev.azure.com/org/project/_workitems/edit/12',signal());assert.equal(d.title,'ADO item');assert.equal(d.version,'3');assert.deepEqual(f.calls.filter(c=>c.method==='tools/call').map(c=>c.params),[{name:'wit_work_item',arguments:{action:'get',project:'project',id:12}}]);}finally{await driver.dispose();await f.close();await rm(dir,{recursive:true,force:true});}
});
test('explicit OAuth uses real SDK state/PKCE callback, session-only credentials, then reads',async()=>{
 const f=await fixture('oauth'),dir=await mkdtemp(path.join(process.env.TMPDIR!,'remote-oauth-'));let challenge='';let opened=0;
 const driver=await createRemoteDriver({userData:dir,chooseConfigFile:async()=>null,confirmStart:async(c:any)=>{if(opened===0)assert.match(c.detail,/session-only/i);return true;},openAuthorization:async(value:string)=>{opened++;const u=new URL(value);challenge=u.searchParams.get('code_challenge')!;assert.equal(u.searchParams.get('code_challenge_method'),'S256');const callback=new URL(u.searchParams.get('redirect_uri')!);callback.searchParams.set('state',u.searchParams.get('state')!);callback.searchParams.set('code','fixture-code');await fetch(callback);},secretBox:{available:()=>false,encrypt:()=>{throw Error();},decrypt:()=>{throw Error();}},isCurrent:()=>true,testNetwork:f.network} as any);
 try{const c=await driver.addHttpConnection('OAuth','https://fixture.example/mcp',signal());await driver.authorize(c.id,signal());assert.equal(opened,1);assert.ok(f.verifier.length>=43);const {createHash}=await import('node:crypto');assert.equal(createHash('sha256').update(f.verifier).digest('base64url'),challenge);assert.equal((await driver.fetch(c.id,'https://x.atlassian.net/wiki/pages/123',signal())).title,'HTTP page');}finally{await driver.dispose();await f.close();await rm(dir,{recursive:true,force:true});}
});
for(const mode of ['json','sse'] as const)test(`real Streamable HTTP ${mode} initializes, calls read and terminates owned session`,async()=>{
 const f=await fixture(mode),dir=await mkdtemp(path.join(process.env.TMPDIR!,'remote-http-'));
 const driver=await createRemoteDriver({userData:dir,chooseConfigFile:async()=>null,confirmStart:async()=>true,openAuthorization:async()=>{},secretBox:{available:()=>false,encrypt:()=>{throw Error();},decrypt:()=>{throw Error();}},isCurrent:()=>true,testNetwork:f.network} as any);
 try{const c=await driver.addHttpConnection('HTTP fixture','https://fixture.example/mcp',signal());assert.equal(f.calls.length,0);await driver.connect(c.id,signal());const doc=await driver.fetch(c.id,'https://example.atlassian.net/wiki/pages/123',signal());assert.equal(doc.title,'HTTP page');assert.equal(doc.version,'4');assert.match(doc.body,/Real fixture body/);assert.doesNotMatch(doc.body,/!\[/);assert.deepEqual(f.calls.filter(c=>c.method==='tools/call').map(c=>c.params.name),['getAccessibleAtlassianResources','getConfluencePage']);await driver.dispose();assert.equal(f.ended,1);}finally{await driver.dispose();await f.close();await rm(dir,{recursive:true,force:true});}
});
