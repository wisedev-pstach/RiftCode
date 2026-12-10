import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,copyFile,chmod,rm,writeFile} from 'node:fs/promises';
import {constants,openSync,closeSync,fstatSync,readSync,readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {prepareActivityLaunch,trustedRuntime} from '../src/main/terminal-activity';
import {claudeActivityHelp} from './fixtures/claude-activity-help';
import {advanceTabActivity,emptyTabActivity} from '../src/renderer/src/tab-activity';
import {TerminalService} from '../src/main/terminal-service';
const base={provider:'claude' as const,version:'2.1.341',help:claudeActivityHelp,command:'/native/claude',args:['--permission-mode','default'],root:'/owned/repo',binding:{sessionId:'owned',generation:1}};
test('no eligible runtime keeps CLI argv and exposes a closed non-sensitive reason',async()=>{
 const p=await prepareActivityLaunch({...base,runtime:'/missing/native/node'});
 assert.deepEqual(p.args,base.args);assert.equal(p.activity,undefined);
 assert.equal(p.activitySnapshot?.reason,'no-observer-runtime');
 const tab=advanceTabActivity(emptyTabActivity(),{root:base.root,visible:false,session:{id:'owned',cwd:base.root,provider:'claude',mode:'edit',status:'running',activity:p.activitySnapshot}});
 assert.match(tab.label,/No observer runtime/);assert.equal(tab.status,'session-active');
});
test('unsupported settings is distinguishable without changing normal CLI launch',async()=>{
 const p=await prepareActivityLaunch({...base,help:'no additive settings advertised'});
 assert.deepEqual(p.args,base.args);assert.equal(p.activitySnapshot?.reason,'settings-unsupported');
});
test('Homebrew-style group-writable prefix is rejected, not silently trusted',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'rift-homebrew-'));
 try{const node=join(dir,'node');await copyFile(process.execPath,node);await chmod(node,0o755);await chmod(dir,0o775);
 assert.equal(trustedRuntime(node),undefined);const p=await prepareActivityLaunch({...base,runtime:node});assert.equal(p.activitySnapshot?.reason,'no-observer-runtime');
 }finally{await chmod(dir,0o700);await rm(dir,{recursive:true,force:true});}
});
test('installed observer starts waiting for callbacks, never claims transport is working',async()=>{
 const p=await prepareActivityLaunch({...base,runtime:process.execPath});
 try{assert.ok(p.activity);assert.equal(p.activity.poll().reason,'waiting-hook');}finally{p.activity?.cleanup();}
});
test('actual fuse reader rejects disabled/unknown wires before any execution, including split sentinels',async()=>{
 const source=readFileSync(new URL('../src/main/terminal-activity/index.ts',import.meta.url),'utf8');
 const tree=ts.createSourceFile('index.ts',source,ts.ScriptTarget.Latest,true);
 const declaration=tree.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='runAsNodeEnabled')!;
 const context=vm.createContext({Buffer,openSync,closeSync,fstatSync,readSync,C:constants});
 vm.runInContext(ts.transpileModule(declaration.getText(tree)+';globalThis.check=runAsNodeEnabled',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,context);
 const dir=await mkdtemp(join(tmpdir(),'rift-fuse-'));
 try{for(const [version,state,expected] of [[1,49,true],[1,48,false],[2,49,false],[1,114,false]] as const){
  const file=join(dir,'fuse');await writeFile(file,Buffer.concat([Buffer.alloc(65530),Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX'),Buffer.from([version,1,state])]));
  assert.equal(context.check(file),expected);
 }}finally{await rm(dir,{recursive:true,force:true});}
});
test('no-runtime diagnostic survives actual PTY start/read without an observer or input',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'rift-runtime-fallback-')),fixture=join(dir,'idle.cjs');
 await writeFile(fixture,"process.stdin.setRawMode(true);process.stdin.resume();console.log('READY');");
 const service=new TerminalService(async()=>process.execPath,async()=>[],async(provider,mode,id,command,root,binding)=>prepareActivityLaunch({...base,provider,command,args:[fixture],root,binding,runtime:'/missing/native/node'}));
 try{const state=await service.start(dir,'claude','edit',80,24);
  assert.equal(state.activity?.reason,'no-observer-runtime');
  for(let n=0;n<3;n++)assert.deepEqual(service.read(state.id,0).state?.activity,state.activity);
  assert.equal(service.read(state.id,0).state?.status,'running');
 }finally{service.reset();await rm(dir,{recursive:true,force:true});}
});
