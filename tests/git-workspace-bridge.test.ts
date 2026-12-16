import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

test('closed main channels validate before acquisition and fence actual pending methods',async()=>{
 const {registerGitWorkspaceIpc}=await import('../src/main/git-workspace/ipc');
 const handlers=new Map<string,Function>();let acquired=0,epoch=0,release:Function=()=>{},started:Function=()=>{};
 const start=new Promise<void>(r=>started=r),pending=new Promise(r=>release=r);
 registerGitWorkspaceIpc({handle:(c:string,h:Function)=>handlers.set(c,h)},async()=>{acquired++;return {load:async()=>{started();return pending;}} as any;},event=>{if(event!=='trusted')throw Error('foreign');const captured=epoch;return ()=>{if(epoch!==captured)throw Error('stale');};});
 assert.equal(handlers.size,3);const load=handlers.get('git-workspace:load')!;
 for(const [sender,args]of [['foreign',[{requestId:'x'}]],['trusted',[{requestId:'x',root:'/tmp'}]],['trusted',[{requestId:'x'},'extra']]]as const)await assert.rejects(()=>load(sender,...args));
 const execute=handlers.get('git-workspace:execute')!;
 for(const action of [{kind:'pull',remoteId:'other'},{kind:'push',force:true},{kind:'commit',paths:['../a'],message:'x'},{kind:'reset'},{kind:'fetch',remoteId:'x',url:'https://example.invalid'}])await assert.rejects(()=>execute('trusted',{requestId:'x',scope:{repositoryToken:'x',comparisonToken:'x'},stateToken:'x',action}));
 assert.equal(acquired,0);const promise=load('trusted',{requestId:'pending'});await start;epoch++;release({ok:true,value:{}});await assert.rejects(promise,/may have completed|stale/);
});
test('unchanged preload exposes exactly three Git channels with unchanged inputs',async()=>{
 const calls:any[]=[];let api:any;
 const source=readFileSync(new URL('../src/preload/index.ts',import.meta.url),'utf8');
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports:{},process:{platform:'linux'},require:(name:string)=>{assert.equal(name,'electron');return {contextBridge:{exposeInMainWorld:(_n:string,a:any)=>api=a},ipcRenderer:{invoke:(...args:any[])=>{calls.push(args);return Promise.resolve(true);}}};}});
 assert.ok(api.gitWorkspace);assert.deepEqual(Object.keys(api.gitWorkspace).sort(),['cancel','execute','load']);
 for(const method of ['load','execute','cancel']){const input={requestId:method};await api.gitWorkspace[method](input);assert.equal(calls.at(-1)[0],`git-workspace:${method}`);assert.equal(calls.at(-1)[1],input);assert.equal(calls.at(-1).length,2);}
});
test('actual main registration uses native binding, busy PTYs and trusted sender epoch',async()=>{
 const source=readFileSync(new URL('../src/main/index.ts',import.meta.url),'utf8');
 const tree=ts.createSourceFile('index.ts',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
 const names=['gitWorkspaceBinding','gitWorkspaceBusyReason','assertGitWorkspaceIdle','registerGitIpc'];
 const declarations=names.map(name=>tree.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name));
 assert.ok(declarations.every(Boolean),'Missing actual main Git registration functions');
 const handlers=new Map<string,Function>();const window={isDestroyed:()=>false,webContents:{isDestroyed:()=>false,mainFrame:{}}};
 let creationBusy=false;
 const state:any={logInfo:()=>{},createDevOpsService:()=>({}),join:(...parts:string[])=>parts.join('/'),app:{getPath:()=>'/fixture-data'},runGit:async()=>'',mainWindow:window,activeAgentProcess:null,gitTerminalStarts:0,gitAgentStarts:0,gitWorkspaceService:null,repositoryGeneration:1,contextComparisonGeneration:1,contextRendererGeneration:1,contextFrameGeneration:1,contextQuitting:false,currentRepositoryPath:'/owned',contextRootPending:null,snapshot:{root:'/owned'},factoryManager:{isBusy:()=>creationBusy},contextBinding:()=>null,
 contextEpoch:()=>{return 'context';},
 terminals:{terminal:{read:()=>({state:null})},review:{read:()=>({state:null})}},
 assertTrustedSender:(event:any)=>{if(event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame)throw Error('Unauthorized');},
 ipcMain:{handle:(c:string,h:Function)=>handlers.set(c,h)},getGitWorkspaceService:()=>({load:async()=>({ok:true,value:'loaded'})}),
 registerGitWorkspaceIpc:(await import('../src/main/git-workspace/ipc')).registerGitWorkspaceIpc};
 vm.createContext(state);vm.runInContext(ts.transpileModule(declarations.map(n=>n!.getText(tree)).join('\n'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,state);
 state.registerGitIpc();assert.equal([...handlers.keys()].filter(channel=>channel.startsWith('git-workspace:')).length,3);const event={sender:window.webContents,senderFrame:window.webContents.mainFrame};
 assert.equal((await handlers.get('git-workspace:load')!(event,{requestId:'x'})).ok,true);
 await assert.rejects(()=>handlers.get('git-workspace:load')!({sender:{},senderFrame:{}},{requestId:'x'}));
 const original=state.gitWorkspaceBinding();state.repositoryGeneration++;assert.notEqual(state.gitWorkspaceBinding().epoch,original.epoch);
 creationBusy=true;assert.match(state.gitWorkspaceBusyReason(),/Creation is working/);creationBusy=false;
 state.terminals.review.read=()=>({state:{status:'running'}});state.terminals.terminal.read=()=>({state:{status:'running'}});state.activeAgentProcess={};assert.equal(state.gitWorkspaceBusyReason(),null);state.gitTerminalStarts=1;assert.match(state.gitWorkspaceBusyReason(),/starting/);assert.doesNotMatch(state.gitWorkspaceBusyReason(),/stop/i);state.gitTerminalStarts=0;state.gitAgentStarts=1;assert.match(state.gitWorkspaceBusyReason(),/starting/);state.gitWorkspaceService={isMutating:()=>true};assert.throws(()=>state.assertGitWorkspaceIdle(),/Git operation/);
});
