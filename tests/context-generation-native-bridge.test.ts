import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
import * as generation from '../src/shared/context-generation';
import {parseSavedGenerationContext,manualGenerationSources} from '../src/main/context-generation/manual-evidence';
import {registerGenerationHandlers} from '../src/main/context-generation/bridge';
const source=readFileSync(new URL('../src/main/index.ts',import.meta.url),'utf8');
export function nativeMainFixture(service:any){
 const ast=ts.createSourceFile('index.ts',source,ts.ScriptTarget.Latest,true);const names=new Set(['savedGenerationContext','contextEpoch','contextLifetime','contextBinding','getGenerationManager','registerGenerationIpc','assertTrustedSender','queueRepositoryLoad','registerIpc','beforeContextQuit','invalidateContextRenderer']);const states=new Set(['mainWindow','snapshot','activeComparisonId','activeTargetBranch','repositoryGeneration','currentRepositoryPath']);
 const nodes=ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.has(n.name!.text)||ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>ts.isIdentifier(d.name)&&(states.has(d.name.text)||d.name.text.startsWith('context'))));
 const handlers=new Map<string,any>();let acquisitions=0;
 const c=vm.createContext({
  factoryGeneration:0,factoryManager:{close:async()=>{}},registerFactoryIpc:()=>{},watchedRoot:null,
  logInfo:()=>{},parseSavedGenerationContext,manualGenerationSources,registerGenerationHandlers,GenerationManager:class{constructor(public options:any){}invalidate(){return service.dispose?.()}existing(){return Promise.resolve(service)}current(){acquisitions++;return Promise.resolve(service)}},repositoryLoadQueue:Promise.resolve(),loadRepository:async()=>({root:'/owned',comparisonId:'other',targetBranch:null}),registerContextWorkspaceIpc:()=>{},app:{getPath:()=>'/private'},console,URL,process:{},getContextManager:()=>{throw Error('fixture unexpected local call')},getRemoteContextManager:()=>{throw Error('fixture unexpected remote call')}});
 c.ipcMain={handle:(n:string,h:any)=>handlers.set(n,h)};
 vm.runInContext(ts.transpileModule(nodes.map(n=>n.getText(ast)).join('\n'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,c);
 const run=(s:string)=>vm.runInContext(s,c);run('mainWindow={isDestroyed:()=>false,webContents:{isDestroyed:()=>false,mainFrame:{}}};snapshot={root:"/owned",comparisonId:"auto",targetBranch:null};currentRepositoryPath="/owned";registerGenerationIpc()');
 const event=run('({sender:mainWindow.webContents,senderFrame:mainWindow.webContents.mainFrame})');
 let api:any;const preload=readFileSync(new URL('../src/preload/index.ts',import.meta.url),'utf8');vm.runInNewContext(ts.transpileModule(preload,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{exports:{},process:{platform:'linux'},require:(name:string)=>name==='electron'?{contextBridge:{exposeInMainWorld:(_n:string,value:any)=>api=value},ipcRenderer:{invoke:(channel:string,input:any)=>handlers.get(channel)(event,input)}}:generation});
 return {api:api.contextGeneration,handlers,event,run,get acquisitions(){return acquisitions}};
}
test('actual renderer and quit hooks await generation cleanup; failed quit retains ownership for retry',async()=>{
 const f=nativeMainFixture({});f.run(`disposals=0;quits=0;fail=true;terminals={reset(){}};watcher=null;attachmentDirectory=null;app.quit=()=>quits++;contextGenerationManager={invalidate:async()=>{disposals++;if(fail)throw Error('retry fixture')}};console={error(){}};`);
 f.run('beforeContextQuit({preventDefault(){}})');await f.run('contextQuitPending');assert.equal(f.run('quits'),0);assert.equal(f.run('contextQuitting'),false);assert.equal(f.run('disposals'),1);
 f.run('fail=false;beforeContextQuit({preventDefault(){}})');await f.run('contextQuitPending');assert.equal(f.run('quits'),1);assert.equal(f.run('disposals'),2);f.run('beforeContextQuit({preventDefault(){throw Error("unexpected")}})');assert.equal(f.run('disposals'),2);
 f.run('contextQuitReady=false;contextQuitting=false;invalidateContextRenderer()');await new Promise(r=>setImmediate(r));assert.equal(f.run('disposals'),3);
});
test('unchanged preload forwards every closed generation method and original payload to actual main registration',async()=>{
 const calls:any[]=[];const service=Object.fromEntries(generation.generationMethods.map(method=>[method,async(input:any)=>{calls.push({method,input});return input}]));const f=nativeMainFixture(service);const scope={repositoryToken:'repo',comparisonToken:'comparison'};
 const inputs:any={load:{scope},resumeBackground:{scope,consent:true},prepare:{scope,provider:'claude',sourceIds:[],includeBackground:false},generate:{scope,planId:'plan',requestId:'request',consent:true},accept:{scope,previewId:'preview'},setIncluded:{scope,included:true},cancel:{requestId:'request'},progress:{scope,requestId:'request'}};
 await assert.rejects(f.api.resumeBackground({scope}),/Invalid context generation request/);
 for(const method of generation.generationMethods){const input=inputs[method];assert.equal(await f.api[method](input),input);assert.deepEqual(calls.at(-1),{method,input});}
});
test('actual native factory reads only cached remote load and native-key saved v4 background; neither grants paths',async()=>{
 const f=nativeMainFixture({});f.run(`createProviderManagedAdapter=async options=>{if(options.root!=='/owned'||options.scratch!=='/private'||options.resolve!==resolveCommand)throw Error('Wrong native provider authority');return {providers:[],run:async()=>''}};resolveCommand=async()=>null;randomUUID=()=> 'fixed';createNativeGenerationService=async options=>options;getRemoteContextManager=()=>({current:async()=>({load:async()=>({ok:true,value:{sources:[{id:'cached',title:'Policy',body:'Cached evidence',included:false}]}})})});getContextManager=()=>({current:async()=>({discover:async()=>({ok:true,scope:{repositoryToken:'r',comparisonToken:'c'}}),generationEvidence:async()=>({ok:true,value:{sources:[{id:'local-grant',label:'Local fixture',body:'Already granted fixture text'}],resources:[]}})})});snapshot.branch='main';`);
 const options=await f.run('getGenerationManager().options.create(contextBinding())');
 const key='rift:review-session:/owned:main:auto:none';let requested:string|null=null;
 const storage={getItem:(k:string)=>{requested=k;return k===key?JSON.stringify({version:4,workspaceContext:{details:'Saved background',links:['https://example.invalid/attached'],resources:[]}}):null}};
 f.run('mainWindow.webContents.executeJavaScript=undefined');const execute=async(script:string)=>vm.runInNewContext(script,{localStorage:storage});
 // Install Electron boundary only; execute the exact fixed JavaScript emitted by production.
 const win=f.run('mainWindow');win.webContents.executeJavaScript=execute;
 assert.equal(await options.background(),'Saved background');assert.equal(requested,key);const evidence=await options.sources();assert.equal(evidence[0].body,'Cached evidence');assert.match(evidence[1].body,/https:\/\/example.invalid\/attached/);assert.match(evidence[1].body,/not fetched/);assert.equal(evidence[2].body,'Already granted fixture text');assert.equal(typeof options.adapter?.run,'function');
 f.run('contextRendererGeneration++');await assert.rejects(options.sources(),/changed/);await assert.rejects(options.background(),/changed/);
});
test('actual comparison intent retires generation before awaiting a snapshot; refresh retires the published epoch',async()=>{
 let disposals=0;const f=nativeMainFixture({dispose:async()=>{disposals++},load:async()=>({})});await f.api.load({scope:{repositoryToken:'r',comparisonToken:'c'}});f.run('snapshot.comparisons=[{id:"other"}];registerIpc()');await f.handlers.get('repository:compare')(f.event,'other');assert.ok(disposals>=1,'comparison change must dispose generation');const before=disposals;await f.run('queueRepositoryLoad("/owned","other","auto",repositoryGeneration)');assert.ok(disposals>before,'snapshot publication must dispose generation');
});
test('progress polling rejects foreign frames and malformed payloads without acquiring a service',async()=>{
 const f=nativeMainFixture({progress:async()=>({})});const scope={repositoryToken:'r',comparisonToken:'c'};const handler=f.handlers.get(generation.generationChannel('progress'));await assert.rejects(handler({...f.event,senderFrame:{}},{scope,requestId:'job'}));await assert.rejects(f.api.progress({scope,requestId:'job',path:'/foreign'}));await assert.rejects(f.api.progress({scope,requestId:'job'}),/unavailable/);assert.equal(f.acquisitions,0);
});
test('actual main and unchanged preload expose exactly the closed generation channels and fence in-flight replies',async()=>{
 let release!:(v:any)=>void;let started!:()=>void;const entered=new Promise<void>(r=>started=r);const f=nativeMainFixture({load:async()=>{started();return new Promise(r=>release=r)}});
 assert.deepEqual(Object.keys(f.api).sort(),[...generation.generationMethods].sort());assert.deepEqual([...f.handlers.keys()].sort(),generation.generationMethods.map(generation.generationChannel).sort());
 const scope={repositoryToken:'r',comparisonToken:'c'};
 await assert.rejects(f.handlers.get(generation.generationChannel('load'))({...f.event,sender:{}},{scope}));assert.equal(f.acquisitions,0);
 await assert.rejects(f.api.load({scope,root:'/foreign'}));assert.equal(f.acquisitions,0);
 const pending=f.api.load({scope});await entered;f.run('contextComparisonGeneration++');release({scope});await assert.rejects(pending,/changed/);
});
