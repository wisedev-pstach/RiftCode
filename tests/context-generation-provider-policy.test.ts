import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import ts from 'typescript';
import {createProviderManagedAdapter} from '../src/main/context-generation/provider-adapter';
import {reviewedProviderVersions,runTextGeneration} from '../src/main/context-generation/process';

// Execute unchanged AST-extracted released functions, not a reimplementation of their decisions.
// VM boundaries contain synthetic metadata only. No OpenCode executable/account/model is used.
const fixture=join(import.meta.dirname,'fixtures/opencode-policy-v2.5.0');
const provenance=JSON.parse(readFileSync(join(fixture,'provenance.json'),'utf8'));
function source(name:string){
 const text=readFileSync(join(fixture,name),'utf8');
 assert.equal(createHash('sha256').update(text).digest('hex'),provenance.files[name].sha256,`upstream source hash: ${name}`);
 return ts.createSourceFile(name,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
}
function nodes(file:ts.SourceFile,predicate:(n:ts.Node)=>boolean){
 const found:ts.Node[]=[];function walk(n:ts.Node){if(predicate(n))found.push(n);ts.forEachChild(n,walk)}walk(file);return found;
}
function one(file:ts.SourceFile,predicate:(n:ts.Node)=>boolean){const found=nodes(file,predicate);assert.equal(found.length,1);return found[0];}
function fn(file:ts.SourceFile,name:string){return one(file,n=>ts.isFunctionDeclaration(n)&&n.name?.text===name).getText(file);}
function variable(file:ts.SourceFile,name:string){return one(file,n=>ts.isVariableDeclaration(n)&&n.name.getText(file)===name) as ts.VariableDeclaration;}
function run(text:string,globals:Record<string,unknown>={}){
 const exports:Record<string,any>={};vm.runInNewContext(ts.transpileModule(text,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,...globals});return exports;
}
const managedSource=source('managed-policy.ts.txt'),pluginSource=source('provider-policy.ts.txt');
const Wildcard=run(fn(source('wildcard.ts.txt'),'match'),{process});
const ManagedPolicy=run(['match','decision','integrationResource','account','accounts'].map(n=>fn(managedSource,n)).join('\n'),{Wildcard});
function retainedProviders(policies:unknown[],credentials:unknown[]=[]){
 const providers=[{provider:{id:'openai',integrationID:'openai',activation:'enabled'}},{provider:{id:'anthropic',integrationID:'anthropic',activation:'enabled'}},{provider:{id:'opencode',activation:'enabled'}},{provider:{id:'org-model',integrationID:'https://fixture.invalid',activation:'enabled'}}];
 const remaining=new Map(providers.map(p=>[p.provider.id,p]));
 const denied=variable(pluginSource,'integrationDenied').initializer!.getText(pluginSource);
 const call=one(pluginSource,n=>ts.isCallExpression(n)&&n.expression.getText(pluginSource)==='ctx.provider.transform') as ts.CallExpression;
 run(`const integrationDenied=${denied};const callback=${call.arguments[0].getText(pluginSource)};callback(providers);`,{
  ManagedPolicy,current:{accounts:ManagedPolicy.accounts(credentials)},policies:()=>policies,
  ConfigIntegration:{suppliers:()=>new Map()},loaded:{entries:[]},runSync:()=>{},Effect:{logDebug:()=>{}},
  providers:{list:()=>providers,remove:(id:string)=>remaining.delete(id)}
 });
 return [...remaining.keys()];
}
async function withConfig(check:(config:any,receipt:any,reason:string)=>void|Promise<void>){
 const root=await mkdtemp(join(tmpdir(),'rift-policy-semantics-'));
 try{
  const receiptFile=join(root,'receipt.json'),exe=join(root,'owned-harmless-cli');
  await writeFile(exe,`#!${process.execPath}\nconst fs=require('node:fs');if(process.argv[2]==='--version'){console.log('2.5.0');process.exit(0)}let body='';process.stdin.on('data',b=>body+=b);process.stdin.on('end',()=>{fs.writeFileSync(${JSON.stringify(receiptFile)},JSON.stringify({config:process.env.OPENCODE_CONFIG_CONTENT,argv:process.argv.slice(2),home:process.env.HOME,body}));console.log(JSON.stringify({type:'text',part:{text:'synthetic receipt only'}}));console.log(JSON.stringify({type:'step_finish',part:{reason:'stop'}}));});`,{mode:0o700});
  const adapter=await createProviderManagedAdapter({root,scratch:root,resolve:async p=>p==='opencode'?exe:null});
  try{
   assert.equal(await adapter.run('opencode','HARMLESS_FIXED_INPUT',new AbortController().signal),'synthetic receipt only');
   const receipt=JSON.parse(await readFile(receiptFile,'utf8'));
   await check(JSON.parse(receipt.config),receipt,adapter.providers.find(p=>p.id==='opencode')!.reason!);
  }finally{await adapter.dispose?.()}
 }finally{await rm(root,{recursive:true,force:true})}
}

test('OpenCode released provider transform preserves model selection with connectionless and saved-account metadata',async()=>{
 await withConfig(config=>{
  const expected=['openai','anthropic','opencode','org-model'];
  assert.deepEqual(retainedProviders(config.policies),expected,'connectionless model providers must remain selectable (wildcard integration.use denies all)');
  const credentials=[
   {integrationID:'openai',value:{metadata:{accountID:'synthetic-account'}}},
   {integrationID:'anthropic',value:{metadata:{orgID:'synthetic-org'}}},
   {integrationID:'https://fixture.invalid',value:{metadata:{accountID:'synthetic-url-account'}}}
  ];
  assert.deepEqual(retainedProviders(config.policies,credentials),expected,'CLI-owned saved account selection must remain available');
  assert.equal(ManagedPolicy.integrationResource('openai','synthetic-account'),'openai#synthetic-account');
 });
});

function literalValues(file:ts.SourceFile,name:string){
 const call=variable(file,name).initializer!;
 const array=one(file,n=>ts.isArrayLiteralExpression(n)&&n.pos>=call.pos&&n.end<=call.end) as ts.ArrayLiteralExpression;
 return array.elements.map(n=>{assert(ts.isStringLiteral(n));return n.text});
}

test('OpenCode generated statements use exact released action/effect vocabulary without blanket integration allow',async()=>{
 const schema=source('policy-schema.ts.txt');const actions=literalValues(schema,'Action'),effects=literalValues(schema,'Effect');
 await withConfig(config=>{
  for(const rule of config.policies){assert.deepEqual(Object.keys(rule).sort(),['action','effect','resource']);assert(actions.includes(rule.action));assert(effects.includes(rule.effect));assert.equal(typeof rule.resource,'string');}
  assert(!config.policies.some((p:any)=>p.action==='integration.use'),'do not bypass organization/account policy with an explicit wildcard allow');
  assert(!config.policies.some((p:any)=>p.action==='provider.use'&&p.effect==='allow'));
  const permissionEffects=literalValues(source('permission-schema.ts.txt'),'Effect');
  for(const rule of config.permissions){assert.deepEqual(Object.keys(rule).sort(),['action','effect','resource']);assert(permissionEffects.includes(rule.effect));}
  assert.deepEqual([...reviewedProviderVersions.opencode],[provenance.release.slice(1)]);
 });
});

test('released MCP/skill/websearch transforms and connect/plugin policy reject ancillary integrations',async()=>{
 await withConfig(config=>{
  for(const action of ['mcp.use','skill.use','plugin.use','integration.connect','websearch.use'])for(const resource of ['fixture','https://fixture.invalid','fixture#synthetic-account'])assert.equal(ManagedPolicy.decision(config.policies,action,resource),'deny',`${action}:${resource}`);
  for(const [expression,entries] of [
   ['ctx.mcp.transform',[['fixture-mcp',{}]]],
   ['ctx.skill.transform',[{id:'fixture-skill'}]],
   ['websearch.transform',[{id:'openai'},{id:'opencode'}]]
  ] as const){
   const call=one(pluginSource,n=>ts.isCallExpression(n)&&n.expression.getText(pluginSource)===expression) as ts.CallExpression;
   const removed:string[]=[];
   run(`const integrationDenied=${variable(pluginSource,'integrationDenied').initializer!.getText(pluginSource)};const callback=${call.arguments[0].getText(pluginSource)};callback(editor);`,{
    ManagedPolicy,current:{accounts:new Map()},policies:()=>config.policies,
    editor:{list:()=>entries,remove:(id:string)=>removed.push(id)}
   });
   assert.equal(removed.length,entries.length,`${expression}: every synthetic ancillary entry removed`);
  }
 });
});

function permissionRuntime(){
 const file=source('permission-policy.ts.txt');
 const declarations=['pathActions','WINDOWS_REST','MACHINE_REST','explicitActions'].map(n=>`const ${variable(file,n).getText(file)};`).join('\n');
 return run(declarations+'\n'+['ignoresCase','matchesAction','isEmpty','fromRules','fallback','matchLast','evaluateRule','evaluate','evaluateAll'].map(n=>fn(file,n)).join('\n'),{
  Wildcard,process,
  // Imported Machine/Workspace schema predicates are deliberately NOT emulated. Test resources
  // use unprefixed POSIX paths: reaching either dependency is a fixture coverage error.
  isMachineName:()=>{throw Error('unexercised imported Machine.Name predicate')},
  isWorkspaceID:()=>{throw Error('unexercised imported Workspace.ID predicate')}
 });
}

test('released permission evaluator allows reads but rejects writes, execution, network and escalation even with saved approvals',async()=>{
 const PermissionPolicy=permissionRuntime();
 await withConfig(config=>{
  const base=PermissionPolicy.fromRules(config.permissions);
  const saved=PermissionPolicy.fromRules([{action:'*',resource:'*',effect:'allow'}]);
  const policy=PermissionPolicy.fallback(base,saved);
  for(const action of ['read','glob','grep','list'])assert.equal(PermissionPolicy.evaluate(policy,action,'src/fixture.ts').effect,'allow');
  for(const action of ['edit','write','shell','bash','execute','task','agent','webfetch','websearch','external_directory','artifact_publish','integration.connect','mcp.fixture','sudo','unknown_future_action']){
   assert.equal(PermissionPolicy.evaluate(policy,action,'src/fixture.ts').effect,'deny',action);
   assert.equal(PermissionPolicy.evaluateAll(policy,action,['src/fixture.ts','/outside/fixture']),'deny',action);
  }
 });
});

test('released noninteractive permission callback rejects needed approval without auto/escalation flags',async()=>{
 const file=source('noninteractive.ts.txt');const replies:any[]=[],diagnostics:string[]=[];
 const reply=variable(file,'replyPermission').initializer!.getText(file);
 const feedback=variable(file,'PERMISSION_REJECTED_FEEDBACK').initializer!.getText(file);
 const runtime=run(`export const replyPermission=${reply};`,{
  input:{auto:false,client:{permission:{reply:async(payload:any)=>{replies.push(payload)}}}},
  UI:{println:(...parts:string[])=>diagnostics.push(parts.join(' ')),Style:{TEXT_WARNING_BOLD:'',TEXT_NORMAL:''}},
  PERMISSION_REJECTED_FEEDBACK:vm.runInNewContext(feedback)
 });
 await runtime.replyPermission({sessionID:'synthetic-session',id:'synthetic-request',action:'edit',resources:['src/fixture.ts']});
 assert.equal(replies.length,1);assert.equal(replies[0].decision,'reject');assert.match(replies[0].message,/cannot ask.*permission/);assert.match(diagnostics.join('\n'),/permission requested: edit.*auto-rejecting/);
 await withConfig((_config,receipt)=>{
  assert.deepEqual(receipt.argv,['run','--standalone','--agent','plan','--format','json']);
  assert(!receipt.argv.some((arg:string)=>/auto|yolo|bypass|resume|continue|escalat/.test(arg)));
 });
});

test('managed account policies still win and disclosure does not claim a bundle/OS sandbox or private credential copy',async()=>{
 class IntegrationDocument {}
 const statements=run(fn(managedSource,'statements'),{ConfigIntegration:{Document:IntegrationDocument}}).statements;
 await withConfig((config,receipt,reason)=>{
  // Earlier-loaded managed statements win (statements reverses config documents, match uses last).
  const org={action:'integration.use',resource:'openai#synthetic-org',effect:'deny'};
  const effective=statements([{type:'document',info:{policies:[org]}},{type:'document',info:{policies:config.policies}}]);
  assert.equal(ManagedPolicy.decision(effective,'integration.use','openai#synthetic-org'),'deny');
  assert.equal(ManagedPolicy.decision(effective,'integration.use','openai#other-org'),'allow');
  assert.deepEqual(retainedProviders(effective,[{integrationID:'openai',value:{metadata:{orgID:'synthetic-org'}}}]),['anthropic','opencode','org-model']);
  assert.equal(receipt.home,process.env.HOME,'leave ordinary login lookup with CLI');
  assert.match(reason,/additional repository reads\/tools/);assert.match(reason,/not a strict bundle or OS sandbox/);assert.match(reason,/Trusted managed settings\/hooks\/plugins may still apply/);assert.match(reason,/session\/cache writes outside/);
 });
});

test('OpenCode 2.5.0 version gate is fresh and rejects old/future/wrong identities before sending input',async()=>{
 const root=await mkdtemp(join(tmpdir(),'rift-opencode-policy-version-'));
 try{
  const exe=join(root,'owned-cli'),versionFile=join(root,'version'),calls=join(root,'calls');
  await writeFile(exe,`#!${process.execPath}\nconst fs=require('node:fs');fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify(process.argv.slice(2))+'\\n');if(process.argv[2]==='--version'){console.log(fs.readFileSync(${JSON.stringify(versionFile)},'utf8'));process.exit(0)}process.stdin.resume();process.stdin.on('end',()=>{console.log(JSON.stringify({type:'text',part:{text:'fixed'}}));console.log(JSON.stringify({type:'step_finish',part:{reason:'stop'}}));});`,{mode:0o700});
  const options={provider:'opencode' as const,executable:exe,root,scratch:root};
  await writeFile(versionFile,'2.5.0');assert.equal(await runTextGeneration(options,'FIXED_ONLY',new AbortController().signal),'fixed');
  await writeFile(versionFile,'2.6.1');assert.equal(await runTextGeneration(options,'FIXED_ONLY',new AbortController().signal),'fixed');
  for(const version of ['2.4.0','3.0.0','2.5.0 (Other CLI)','2.5.0\nextra']){
   await writeFile(versionFile,version);await assert.rejects(runTextGeneration(options,'MUST_NOT_SEND',new AbortController().signal),/Unsupported opencode CLI version/);
  }
  const argv=(await readFile(calls,'utf8')).trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(argv.filter(args=>args[0]==='--version').length,6);assert.equal(argv.filter(args=>args[0]==='run').length,2);
 }finally{await rm(root,{recursive:true,force:true})}
});
