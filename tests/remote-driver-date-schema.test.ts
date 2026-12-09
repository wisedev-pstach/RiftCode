import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import path from 'node:path';
import {createRemoteDriver} from '../src/main/remote-context/driver';
import {pageCall,parseSource,schemaCall} from '../src/main/remote-context/read-plan';

// Source-generated complete tool input schemas, not a live tools/list capture.
// Provenance pins Microsoft source, transitive date declaration and real SDK enum.
const bytes=readFileSync(new URL('./fixtures/official-catalog-date/catalog.json',import.meta.url));
const catalog=JSON.parse(bytes.toString());
const provenance=JSON.parse(readFileSync(new URL('./fixtures/official-catalog-date/provenance.json',import.meta.url),'utf8'));
const url='https://dev.azure.com/org/project/_workitems/edit/12';
const signal=()=>new AbortController().signal;

test('complete official date catalog retrieves a work item through actual MCP transport with only fixed get arguments',async()=>{
 assert.equal(createHash('sha256').update(bytes).digest('hex'),provenance.catalogSha256);
 assert.deepEqual(catalog[0].inputSchema.properties.asOf,{description:'Retrieve the work item as of a specific date. Used for: get.',type:'string',format:'date-time'});
 const calls:any[]=[];
 const server=createServer(async(req,res)=>{
  res.setHeader('content-type','application/json');
  if(req.method==='GET'){res.writeHead(405);res.end();return;}
  if(req.method==='DELETE'){res.end('{}');return;}
  let body='';for await(const chunk of req)body+=chunk;
  const m=JSON.parse(body);calls.push(m);
  if(m.id===undefined){res.writeHead(202);res.end();return;}
  let result:any;
  if(m.method==='initialize'){res.setHeader('mcp-session-id','date-schema-fixture');result={protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'official-date-schema-fixture',version:'1'}};}
  else if(m.method==='tools/list')result={tools:catalog};
  else if(m.method==='tools/call')result={content:[],structuredContent:{id:12,fields:{'System.Title':'Official catalog item','System.Description':'<p>Read body</p>','Microsoft.VSTS.Common.AcceptanceCriteria':'Date contract retained'}}};
  else {res.writeHead(400);res.end();return;}
  res.end(JSON.stringify({jsonrpc:'2.0',id:m.id,result}));
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 const port=(server.address() as any).port;
 const dir=await mkdtemp(path.join(process.env.TMPDIR!,'remote-date-'));
 const driver=await createRemoteDriver({userData:dir,chooseConfigFile:async()=>null,confirmStart:async()=>true,openAuthorization:async()=>{throw Error('unexpected authorization');},secretBox:{available:()=>false,encrypt:()=>{throw Error();},decrypt:()=>{throw Error();}},isCurrent:()=>true,testNetwork:async(input,init)=>{assert.equal(new URL(String(input)).origin,'https://mcp.dev.azure.com');return fetch(`http://127.0.0.1:${port}/org`,init);}});
 try{
  const c=await driver.addHttpConnection('Owned schema fixture','https://mcp.dev.azure.com/org',signal());
  await driver.connect(c.id,signal());
  const doc=await driver.fetch(c.id,url,signal());
  assert.equal(doc.title,'Official catalog item');assert.match(doc.body,/Read body/);assert.match(doc.body,/Date contract retained/);assert.equal(doc.partial,false);
  assert.deepEqual(calls.filter(m=>m.method==='tools/call').map(m=>m.params),[{name:'wit_work_item',arguments:{action:'get',project:'project',id:12}}]);
  assert.deepEqual(pageCall(catalog,parseSource('https://dev.azure.com/org/project/_wiki/wikis/wiki/12')),{name:'wiki',arguments:{action:'get_page_content',url:'https://dev.azure.com/org/project/_wiki/wikis/wiki/12'}});
 }finally{await driver.dispose();await new Promise<void>(r=>server.close(()=>r()));await rm(dir,{recursive:true,force:true});}
});

const getArgs={action:'get',project:'project',id:12};
const reject=(tools:any[],args=getArgs)=>assert.throws(()=>schemaCall(tools,'wit_work_item',args),{code:'unsupported'});
for(const [label,mutation] of Object.entries({
 enum:{enum:['delete']},const:{const:'delete'},default:{default:'2026-01-01T00:00:00Z'},
 not:{not:{const:'delete'}},conditional:{if:{const:'delete'},then:{const:'execute'}},
 ref:{$ref:'#/$defs/executor'},union:{anyOf:[{type:'string'}]},
 pattern:{pattern:'.*'},minLength:{minLength:1},maxLength:{maxLength:64},
 unknownFormat:{format:'unknown'},uriFormat:{format:'uri'},noFormat:{format:undefined},
 wrongType:{type:'number'},arrayType:{type:['string','null']},badDescription:{description:1},badTitle:{title:false},
}))test(`official asOf closed metadata rejects ${label}`,()=>{
 const tools=structuredClone(catalog);Object.assign(tools[0].inputSchema.properties.asOf,mutation);reject(tools);
});
test('official asOf cannot become required or be supplied even as undefined',()=>{
 const tools=structuredClone(catalog);tools[0].inputSchema.required.push('asOf');reject(tools);
 for(const asOf of ['2026-01-01T00:00:00Z','delete',undefined])reject(catalog,{...getArgs,asOf} as any);
});
for(const key of ['operation','executor','command','run','historicalAsOf'])test(`official catalog rejects unknown optional ${key} even with date metadata`,()=>{
 const tools=structuredClone(catalog);tools[0].inputSchema.properties[key]={type:'string',format:'date-time'};reject(tools);
});
test('date-time permission does not escape to known fields, array items or other tools',()=>{
 for(const key of ['project','iterationId','continuationToken']){const tools=structuredClone(catalog);tools[0].inputSchema.properties[key].format='date-time';reject(tools);}
 const arrays=structuredClone(catalog);arrays[0].inputSchema.properties.fields.items.format='date-time';reject(arrays);
 const wiki=structuredClone(catalog);wiki[1].inputSchema.properties.asOf=wiki[0].inputSchema.properties.asOf;
 assert.throws(()=>pageCall(wiki,parseSource('https://dev.azure.com/org/project/_wiki/wikis/wiki/12')),{code:'unsupported'});
});
test('complete official schema still checks action enums and unrelated optional constraints',()=>{
 const tools=structuredClone(catalog);tools[0].inputSchema.properties.action.enum=['delete'];reject(tools);
 const optional=structuredClone(catalog);optional[0].inputSchema.properties.iterationId.not={const:'execute'};reject(optional);
 const duplicate=structuredClone(catalog);duplicate.push(duplicate[0]);reject(duplicate);
});
