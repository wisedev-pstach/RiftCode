import {test} from 'node:test';import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';import vm from 'node:vm';import ts from 'typescript';
import {registerRemoteContextIpc} from '../src/main/remote-context/ipc';
const inputs={load:{requestId:'r'},importConnections:{provider:'claude'},addHttpConnection:{label:'Server',endpoint:'https://example.test/mcp'},addAzureCliConnection:{},connect:{connectionId:'c'},authorize:{connectionId:'c'},fetch:{connectionId:'c',url:'https://example.test/wiki/1',sourceId:null},setIncluded:{sourceId:'s',included:true},removeSource:{sourceId:'s'},forgetConnection:{connectionId:'c'},cancel:{requestId:'r'}};
const scope={repositoryToken:'repo',comparisonToken:'comparison'};
const channel=(m:string)=>'remote-context:'+m.replace(/[A-Z]/g,c=>'-'+c.toLowerCase());
const input=(m:string,v:object)=>m==='load'||m==='cancel'?v:{requestId:'r',scope,...v};
test('closed IPC validates all DTOs before acquisition and fences pending actual work',async()=>{
 const handlers=new Map<string,Function>();let acquired=0,epoch=1;let release:Function=()=>{};let started:Function=()=>{};
 const began=new Promise<void>(r=>started=r);const api:any={};for(const m of Object.keys(inputs))api[m]=async()=>null;
 api.fetch=async()=>{started();return new Promise(r=>release=r)};
 registerRemoteContextIpc({handle:(c,h)=>handlers.set(c,h)},async()=>{acquired++;return api},e=>{if(e!=='trusted')throw Error('sender')},()=>epoch);
 assert.equal(handlers.size,11);
 for(const [m,v] of Object.entries(inputs)){
  const h=handlers.get(channel(m))!;for(const bad of [{...input(m,v),token:'secret'},[],null,{...input(m,v),requestId:'../bad'}])await assert.rejects(h('trusted',bad));
  await assert.rejects(h('trusted',input(m,v),{}));await assert.rejects(h('foreign',input(m,v)));
 }
 assert.equal(acquired,0);
 const pending=handlers.get(channel('fetch'))!('trusted',input('fetch',inputs.fetch));await began;epoch++;release({ok:true});await assert.rejects(pending);assert.equal(acquired,1);
});
test('actual preload forwards exactly eleven closed remote methods',async()=>{
 let api:any;const calls:any[]=[];const source=await readFile(new URL('../src/preload/index.ts',import.meta.url),'utf8');
 const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
 vm.runInNewContext(code,{exports:{},process:{platform:'linux'},require:(name:string)=>{assert.equal(name,'electron');return {contextBridge:{exposeInMainWorld:(_n:string,v:unknown)=>api=v},ipcRenderer:{invoke:(...args:any[])=>{calls.push(args);return Promise.resolve()}}}}});
 assert.ok(api.remoteContext,'actual bridge exposes remoteContext');assert.deepEqual(Object.keys(api.remoteContext).sort(),Object.keys(inputs).sort());
 for(const [m,v]of Object.entries(inputs)){const dto=input(m,v);await api.remoteContext[m](dto);assert.equal(calls.at(-1)[0],channel(m));assert.equal(calls.at(-1).length,2);assert.equal(calls.at(-1)[1],dto)}
});
