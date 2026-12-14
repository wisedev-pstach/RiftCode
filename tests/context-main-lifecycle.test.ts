import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {ContextManager} from '../src/main/context-manager';
import {registerContextWorkspaceIpc} from '../src/main/context-ipc';
const source=readFileSync(new URL('../src/main/index.ts',import.meta.url),'utf8');
function fixture(){
 const ast=ts.createSourceFile('index.ts',source,ts.ScriptTarget.Latest,true);
 const functions=new Set(['sameSnapshotContent','contextEpoch','contextLifetime','contextBinding','chooseContextReference','invalidateContextRenderer','beforeContextQuit','getContextManager','openRepository','queueRepositoryLoad','assertTrustedSender','registerIpc','createWindow']);
 const states=new Set(['pendingDevOpsReference','mainWindow','snapshot','activeComparisonId','activeTargetBranch','repositoryLoadQueue','repositoryGeneration','currentRepositoryPath','contextManager','contextRendererGeneration','contextQuitting','contextQuitReady','contextQuitPending']);
 const nodes=ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&functions.has(n.name!.text)||ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>ts.isIdentifier(d.name)&&(states.has(d.name.text)||d.name.text.startsWith('context')))||ts.isExpressionStatement(n)&&n.getText(ast).startsWith('app.on("before-quit"'));
 const handlers=new Map<string,any>(),events=new Map<string,any>(),errors:unknown[][]=[];let resets=0,picks=0,creates=0,disposes=0,quitCalls=0,watchCloses=0,attachmentRemovals=0;
 let finishPick!:(v:any)=>void;let finishDiscover!:(v:any)=>void;let failDispose=false;let closeWait:Promise<void>|null=null;
 class Window{
  destroyed=false;callbacks=new Map<string,any>();webCallbacks=new Map<string,any>();
  webContents={mainFrame:{},isDestroyed:()=>this.destroyed,on:(name:string,fn:any)=>this.webCallbacks.set(name,fn),setWindowOpenHandler:()=>{},send:()=>{}};
  isDestroyed(){return this.destroyed;} on(name:string,fn:any){this.callbacks.set(name,fn);}once(){} setMenuBarVisibility(){}loadFile(){}loadURL(){}
 }
 const value={root:'/fixture',comparisonId:'work',targetBranch:'main',startRevision:'abc',endRevision:'def',updatedAt:1,files:[],comparisons:[{id:'work'},{id:'branch'}],targetBranches:[{ref:'other'}]};
 const context=vm.createContext({
  factoryGeneration:0,factoryManager:{close:async()=>{}},registerFactoryIpc:()=>{},closeFactoryForRenderer:()=>{},watchedRoot:null,
  logInfo:()=>{},resetSessions:()=>{resets++;},ContextManager,registerContextWorkspaceIpc,BrowserWindow:Window,dialog:{showOpenDialog:async()=>{picks++;return new Promise(r=>finishPick=r);}},app:{getPath:()=>'/fixture-data',on:(name:string,fn:any)=>events.set(name,fn),quit:()=>{quitCalls++;events.get('before-quit')?.({preventDefault(){}});}},createContextService:async()=>{creates++;return {discover:async()=>new Promise(r=>finishDiscover=r),dispose:async()=>{disposes++;if(failDispose)throw Error('cleanup failed');if(closeWait)await closeWait;}};},ipcMain:{handle:(name:string,fn:any)=>handlers.set(name,fn)},terminals:{reset:()=>resets++},terminal:{checkpoints:{clear:()=>{}}},loadRepository:async()=>value,watchRepository:()=>{},refreshTimer:null,watcher:{close:()=>watchCloses++},attachmentDirectory:'/owned-attachment-fixture',rm:async()=>{attachmentRemovals++;},join:()=>'/fixture',__dirname:'/fixture',process:{platform:'linux',env:{}},console:{error:(...args:unknown[])=>errors.push(args)}});
 vm.runInContext(ts.transpileModule(nodes.map(n=>n.getText(ast)).join('\n'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,context);
 const run=(code:string)=>vm.runInContext(code,context);run('snapshot='+JSON.stringify(value)+';currentRepositoryPath=snapshot.root;activeComparisonId="work";activeTargetBranch="main";');
 return {run,handlers,events,errors,context,get watchCloses(){return watchCloses;},get attachmentRemovals(){return attachmentRemovals;},get window(){return run('mainWindow');},get picks(){return picks;},get creates(){return creates;},get resets(){return resets;},get disposes(){return disposes;},get quitCalls(){return quitCalls;},pick:(path:string)=>finishPick({canceled:false,filePaths:[path]}),finish:()=>finishDiscover({ok:true}),fail:(v:boolean)=>failDispose=v,waitClose:(p:Promise<void>|null)=>closeWait=p};
}
const tick=()=>new Promise(r=>setImmediate(r));
test('actual entrypoint gates lazy acquisition before a live window exists',async()=>{
 const f=fixture();f.run('registerIpc()');assert.equal(f.creates,0);
 const invoke=f.handlers.get('context-workspace:discover');assert.equal(typeof invoke,'function');
 await assert.rejects(()=>invoke({sender:{},senderFrame:{}},{requestId:'one'}),/Unauthorized/);assert.equal(f.creates,0);
 f.run('createWindow()');assert.equal(f.creates,0);assert.equal(f.run('contextEpoch()'),f.run('contextEpoch()'));
});
test('actual renderer lifecycle always invalidates and disposes without extra terminal resets',async()=>{
 for(const event of ['did-start-navigation','render-process-gone','destroyed','closed']){
  const f=fixture();f.run('createWindow()');await f.run('getContextManager().current()');
  const before=f.run('contextEpoch()');
  if(event==='closed')f.window.callbacks.get(event)();else f.window.webCallbacks.get(event)({},'',false,true);
  await tick();assert.notEqual(f.run('contextEpoch()'),before,event);assert.equal(f.disposes,1,event);assert.equal(f.resets,1,event);
 }
});
test('repository reopen waits for old Context IO before snapshot publication, including A to B to A',async()=>{
 const f=fixture();f.run('createWindow()');await f.run('getContextManager().current()');let release!:()=>void;f.waitClose(new Promise<void>(r=>release=r));
 const before=f.run('contextEpoch()');let finished=false;const open=f.run('openRepository("/fixture")').then(()=>finished=true);await tick();
 assert.equal(f.disposes,1);assert.equal(finished,false);assert.equal(f.run('contextBinding()'),null);release();await open;assert.notEqual(f.run('contextEpoch()'),before);assert.equal(f.resets,1);
 const epoch=f.run('contextEpoch()');await f.run('openRepository("/other")');await f.run('openRepository("/fixture")');assert.notEqual(f.run('contextEpoch()'),epoch);
});
test('actual before-quit awaits cleanup, retries failure and permits only idempotent reentrant quit',async()=>{
 const f=fixture();f.run('createWindow()');await f.run('getContextManager().current()');f.fail(true);let prevented=0;
 const quit=f.events.get('before-quit');quit({preventDefault(){prevented++;}});await tick();
 assert.equal(prevented,1);assert.equal(f.quitCalls,0);assert.equal(f.run('contextQuitting'),false);assert.equal(f.disposes,1);assert.equal(f.errors.length,1);assert.equal(f.watchCloses,0);assert.equal(f.attachmentRemovals,0);
 f.fail(false);await f.run('getContextManager().current()');let release!:()=>void;f.waitClose(new Promise<void>(r=>release=r));
 quit({preventDefault(){prevented++;}});quit({preventDefault(){prevented++;}});await tick();assert.equal(f.quitCalls,0);assert.equal(f.run('contextBinding()'),null);
 release();await tick();assert.equal(f.quitCalls,1);assert.equal(f.run('contextQuitReady'),true);assert.equal(f.resets,2);assert.equal(f.disposes,3);assert.equal(f.watchCloses,1);assert.equal(f.attachmentRemovals,1);
 quit({preventDefault(){throw Error('must allow reentry');}});assert.equal(f.disposes,3);
});
test('actual comparison start rejects pending native work even on synchronous switch-back',async()=>{
 const f=fixture();f.run('createWindow();registerIpc()');const event={sender:f.window.webContents,senderFrame:f.window.webContents.mainFrame};
 const pending=f.handlers.get('context-workspace:discover')(event,{requestId:'one'});await tick();
 const epoch=f.run('contextEpoch()');const a=f.handlers.get('repository:compare')({},'branch'),b=f.handlers.get('repository:compare')({},'work');
 assert.notEqual(f.run('contextEpoch()'),epoch);f.finish();assert.equal((await pending).code,'stale');await Promise.all([a,b]);
});
test('pending actual method rejects refreshed native snapshot and frame replacement',async()=>{
 for(const mutation of ['snapshot={...snapshot,updatedAt:2}','snapshot={...snapshot,startRevision:"new"}','mainWindow.webContents.mainFrame={}']){
  const f=fixture();f.run('createWindow();registerIpc()');const event={sender:f.window.webContents,senderFrame:f.window.webContents.mainFrame};
  const pending=f.handlers.get('context-workspace:discover')(event,{requestId:'one'});await tick();f.run(mutation);f.finish();if(mutation.startsWith('mainWindow'))await assert.rejects(pending,/Unauthorized/);else assert.equal((await pending).code,'stale');assert.equal(f.resets,0);
 }
});
test('native snapshot publication invalidates pending scope even with identical timestamp and revisions',async()=>{
 const f=fixture();f.run('createWindow();registerIpc()');const epoch=f.run('contextEpoch()');
 await f.run('queueRepositoryLoad("/fixture","work","main",repositoryGeneration)');
 assert.notEqual(f.run('contextEpoch()'),epoch);
});
test('cleanup failure does not block repository open but Context cannot create until cleanup retry succeeds',async()=>{
 const f=fixture();f.run('createWindow()');await f.run('getContextManager().current()');f.fail(true);
 const loaded=await f.run('openRepository("/fixture")');assert.equal(loaded.root,'/fixture');assert.equal(f.errors.length,1);
 await assert.rejects(f.run('getContextManager().current()'),/cleanup failed/);assert.equal(f.creates,1);
 f.fail(false);await f.run('getContextManager().current()');assert.equal(f.creates,2);assert.equal(f.resets,1);
});
test('subframe navigation preserves service and target-branch start fences immediately without resetting terminals',async()=>{
 const f=fixture();f.run('createWindow();registerIpc()');const service=await f.run('getContextManager().current()');const epoch=f.run('contextEpoch()');
 f.window.webCallbacks.get('did-start-navigation')({},'',false,false);assert.equal(f.run('contextEpoch()'),epoch);assert.equal(await f.run('getContextManager().current()'),service);assert.equal(f.resets,0);
 const changing=f.handlers.get('repository:target-branch')({},'other');assert.notEqual(f.run('contextEpoch()'),epoch);assert.equal(f.run('contextBinding()'),null);await changing;assert.equal(f.resets,0);
});
test('native Context picker preserves literal path but never publishes across root/comparison/frame changes',async()=>{
 for(const mutation of ['', 'activeComparisonId="branch"','repositoryGeneration++','snapshot={...snapshot,updatedAt:3}','mainWindow.webContents.mainFrame={}','createWindow()']){
  const f=fixture();f.run('createWindow()');const pending=f.run('chooseContextReference("file")');assert.equal(f.picks,1);f.run(mutation);f.pick('/literal/ [x] .md');
  if(mutation)await assert.rejects(pending,/changed/);else assert.equal(await pending,'/literal/ [x] .md');assert.equal(f.creates,0);assert.equal(f.resets,0);
 }
});
test('a watcher refresh that finds nothing changed keeps the published snapshot; a working-tree change republishes',async()=>{
 const f=fixture();f.run('createWindow();registerIpc()');const refresh=f.handlers.get('repository:refresh');
 await refresh({});const epoch=f.run('contextEpoch()');
 await refresh({});assert.equal(f.run('contextEpoch()'),epoch);
 f.run('contextTreeDirty=true');await refresh({});assert.notEqual(f.run('contextEpoch()'),epoch);
});
