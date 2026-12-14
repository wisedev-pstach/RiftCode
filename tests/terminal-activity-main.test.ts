import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {providerArgs,openCodeInteractiveArgs} from '../src/shared/terminal';
const source=readFileSync(new URL('../src/main/index.ts',import.meta.url),'utf8');
function actualResolver(globals:any){
 const tree=ts.createSourceFile('index.ts',source,ts.ScriptTarget.Latest,true);let arrow:ts.ArrowFunction|undefined;
 function visit(n:ts.Node){if(ts.isNewExpression(n)&&n.expression.getText(tree)==='TerminalWorkspace')arrow=n.arguments?.[2] as ts.ArrowFunction;ts.forEachChild(n,visit);}visit(tree);assert.ok(arrow);
 const js=ts.transpileModule(`globalThis.resolver=${arrow.getText(tree)}`,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 const context=vm.createContext({providerArgs,openCodeInteractiveArgs,...globals});vm.runInContext(js,context);return context.resolver;
}
test('actual main launch resolver adds observation per explicit launch, preserves permissions/resume and never writes notify/trust',async()=>{
 const calls:any[]=[];const help='  --settings <file-or-json> Settings file or JSON string to load more settings from';const resolver=actualResolver({terminalMetadataCommand:async(...a:any[])=>{calls.push(a);return help;},prepareActivityLaunch:async(o:any)=>{calls.push(o);return {args:[...o.args,'--settings','/private/settings.json']};}});
 const id='11111111-1111-1111-1111-111111111111',binding={sessionId:'pty-main-owned',generation:3};
 const result=await resolver('claude','review',id,'/usr/local/bin/claude','/repo',binding);
 assert.ok(!Array.isArray(result),'main must install optional native observation resources');
 assert.deepEqual(Array.from(result.args).slice(0,4),['--permission-mode','plan','--resume',id]);
 assert.equal(calls.length,2);assert.equal(calls[0][1][0],'--help');assert.equal(calls[1].help,help);assert.equal(calls[1].binding,binding);assert.equal(calls[1].resumeSessionId,id);
 assert.doesNotMatch(JSON.stringify(calls),/trusted_hash|notify=|allowManagedHooksOnly|disableAllHooks/);
});
test('main observation/version failure keeps original launch; OpenCode stays honest, .cmd guard unchanged',async()=>{
 let count=0;const resolver=actualResolver({terminalMetadataCommand:async()=>{count++;throw Error('unavailable');},prepareActivityLaunch:async()=>{throw Error('unavailable');}});
 assert.deepEqual(Array.from(await resolver('claude','edit',undefined,'/native/claude','/repo',{sessionId:'s',generation:0})),providerArgs('claude','edit'));
 assert.deepEqual(Array.from(await resolver('codex','review',undefined,'C:\\codex.cmd','/repo',{sessionId:'s',generation:0})),providerArgs('codex','review'));
 assert.equal(count,1);
});
