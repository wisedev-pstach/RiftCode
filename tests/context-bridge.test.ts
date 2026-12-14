import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

test('actual preload exposes only the eight typed Context calls with unchanged DTOs',async()=>{
 const calls:unknown[][]=[];let exposed:any;
 const source=readFileSync(new URL('../src/preload/index.ts',import.meta.url),'utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(compiled,{exports:{},process:{platform:'linux'},require:(name:string)=>{
  assert.equal(name,'electron');return{contextBridge:{exposeInMainWorld:(name:string,value:unknown)=>{assert.equal(name,'rift');exposed=value;}},ipcRenderer:{invoke:async(...args:unknown[])=>{calls.push(args);return 'native-result';}}};
 }});
 assert.ok(exposed.context,'Context API is missing from actual preload');
 assert.deepEqual(Object.keys(exposed.context).sort(),['discover','briefing','file','document','chooseReference','forgetReference','refresh','cancel'].sort());
 for(const [method,channel] of Object.entries({discover:'discover',briefing:'briefing',file:'file',document:'document',chooseReference:'choose-reference',forgetReference:'forget-reference',refresh:'refresh',cancel:'cancel'})){
  const input={requestId:'sample'};assert.equal(await exposed.context[method](input),'native-result');
  assert.deepEqual(calls.at(-1),['context-workspace:'+channel,input]);
 }
});
