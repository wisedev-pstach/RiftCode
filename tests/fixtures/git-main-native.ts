import {readFileSync} from 'node:fs';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';
import {createGitWorkspaceService} from '../../src/main/git-workspace/service';
import {registerGitWorkspaceIpc} from '../../src/main/git-workspace/ipc';
import {loadRepository} from '../../src/main/git';
const repo=fileURLToPath(new URL('../..',import.meta.url));
export async function nativeMainFixture(target='origin/main'){
 const base=await mkdtemp(join(process.env.TMPDIR!,'git-main-native-')),root=join(base,'owned-work'),remote=join(base,'owned-bare.git');await mkdir(root);
 const git=(...args:string[])=>execFileSync('git',['-C',root,...args],{encoding:'utf8',env:{...process.env,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1',GIT_TERMINAL_PROMPT:'0'}}).trim();
 git('init','-b','main');git('config','user.name','Synthetic Reviewer');git('config','user.email','review@example.invalid');git('config','commit.gpgsign','false');
 await writeFile(join(root,'selected.txt'),'base selected\n');await writeFile(join(root,'unrelated.txt'),'base unrelated\n');git('add','--','selected.txt','unrelated.txt');git('commit','-m','Synthetic base');git('branch','topic');
 execFileSync('git',['init','--bare','-b','main',remote]);git('remote','add','origin',remote);git('push','-u','origin','main');git('push','origin','topic');git('config','branch.topic.remote','origin');git('config','branch.topic.merge','refs/heads/topic');
 const counters:any={calls:[],refresh:0,queue:0,events:0,invalidate:{generation:0,context:0,remote:0},snapshots:[],deliveries:[]};
 const handlers=new Map<string,Function>(),listeners=new Map<string,Set<Function>>();
 let api:any;const event:any={};
 const wc:any={isDestroyed:()=>false,mainFrame:{},send:(channel:string,...args:any[])=>{counters.events++;const p=Promise.all([...listeners.get(channel)??[]].map(cb=>cb({},...args)));counters.deliveries.push(p);}};event.sender=wc;event.senderFrame=wc.mainFrame;
 const state:any={logInfo:()=>{},createDevOpsService:()=>({}),join:(...parts:string[])=>parts.join('/'),app:{getPath:()=>'/fixture-data'},runGit:async()=>'',contextTreeDirty:true,contextRefreshQueued:null,contextWatchFilter:null,gitWorkspaceService:null,gitTerminalStarts:0,gitAgentStarts:0,activeAgentProcess:null,mainWindow:{isDestroyed:()=>false,webContents:wc},repositoryGeneration:1,contextComparisonGeneration:1,contextRendererGeneration:1,contextFrameGeneration:1,contextFrame:wc.mainFrame,contextRootPending:null,contextQuitting:false,currentRepositoryPath:root,activeComparisonId:'working-tree',activeTargetBranch:target,contextSnapshotGeneration:0,repositoryLoadQueue:Promise.resolve(),snapshot:await loadRepository(root,'working-tree',target),
 terminals:{terminal:{read:()=>({state:null})},review:{read:()=>({state:null})}},
 factoryManager:{isBusy:()=>false},
 contextBinding:()=>({key:'owned-main-binding',snapshot:state.snapshot}),contextEpoch:()=>String(state.contextSnapshotGeneration),
 createGitWorkspaceService:(options:any)=>{const service=createGitWorkspaceService(options);return {...service,load:async(i:any)=>{const r=await service.load(i);counters.calls.push({method:'load',input:i,result:r});return r;},execute:async(i:any)=>{const r=await service.execute(i);counters.calls.push({method:'execute',input:i,result:r});return r;},cancel:async(i:any)=>{const r=await service.cancel(i);counters.calls.push({method:'cancel',input:i,result:r});return r;}};},registerGitWorkspaceIpc,
 loadRepository:async(...args:any[])=>{counters.queue++;const r=await (loadRepository as any)(...args);counters.snapshots.push({branch:r.branch,comparisonId:r.comparisonId,targetBranch:r.targetBranch});return r;},
 contextGenerationManager:{invalidate:async()=>{counters.invalidate.generation++;}},contextManager:{invalidate:async()=>{counters.invalidate.context++;}},contextRemoteManager:{invalidate:async()=>{counters.invalidate.remote++;}},
 assertTrustedSender:(e:any)=>{if(e.sender!==wc||e.senderFrame!==wc.mainFrame)throw Error('Unauthorized');},ipcMain:{handle:(c:string,h:Function)=>handlers.set(c,h)}};
 state.activeComparisonId=state.snapshot.comparisonId;state.activeTargetBranch=state.snapshot.targetBranch??'auto';
 const source=readFileSync(repo+'/src/main/index.ts','utf8'),tree=ts.createSourceFile('index.ts',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
 const names=['sameSnapshotContent','contextEpoch','contextLifetime','contextBinding','queueRepositoryLoad','gitWorkspaceBinding','gitWorkspaceBusyReason','assertGitWorkspaceIdle','getGitWorkspaceService','registerGitIpc'];
 const declarations=names.map(name=>{const n=tree.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name);if(!n)throw Error('Missing production '+name);return n.getText(tree);});
 const register=tree.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='registerIpc') as ts.FunctionDeclaration;
 const refresh=(register.body!.statements as any).find((n:any)=>n.getText(tree).startsWith('ipcMain.handle("repository:refresh"'));if(!refresh)throw Error('Missing production refresh handler');
 vm.createContext(state);vm.runInContext(ts.transpileModule(declarations.join('\n')+'\n'+refresh.getText(tree),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,state);state.registerGitIpc();
 const ipcRenderer={invoke:async(channel:string,...args:any[])=>{if(channel==='repository:refresh')counters.refresh++;const value=await handlers.get(channel)!(event,...args);await Promise.all(counters.deliveries);return value;},on:(channel:string,cb:Function)=>{if(!listeners.has(channel))listeners.set(channel,new Set());listeners.get(channel)!.add(cb);},removeListener:(channel:string,cb:Function)=>listeners.get(channel)?.delete(cb)};
 vm.runInNewContext(ts.transpileModule(readFileSync(repo+'/src/preload/index.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports:{},process:{platform:'linux'},require:(name:string)=>{if(name!=='electron')throw Error(name);return {contextBridge:{exposeInMainWorld:(_name:string,value:any)=>api=value},ipcRenderer};}});
 return {base,root,remote,git,state,counters,api};
}
