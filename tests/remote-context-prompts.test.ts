import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {buildTerminalReview} from '../src/shared/review-request';
const read=(path:string)=>readFileSync(new URL('../src/renderer/src/'+path,import.meta.url),'utf8');
const remote=ts.createSourceFile('remote.ts',read('remote-context.component.ts'),ts.ScriptTarget.Latest,true);
const fn=remote.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='remoteSnapshotContext')!;
const app=ts.createSourceFile('app.ts',read('app.component.ts'),ts.ScriptTarget.Latest,true);
const cls=app.statements.find(n=>ts.isClassDeclaration(n)&&n.name?.text==='AppComponent') as ts.ClassDeclaration;
const methods=cls.members.filter(n=>n.name&&['workspaceContextSection','withWorkspaceContext','remotePromptGuard'].includes(n.name.getText(app))).map(n=>n.getText(app)).join('\n');
const sandbox:any={Date};vm.runInNewContext(ts.transpileModule(`${fn.getText(remote).replace('export ','')}\nclass Probe{${methods}};globalThis.Probe=Probe;`,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,sandbox);
const snapshot={id:'opaque',title:'Actual source',url:'https://fixture.atlassian.net/wiki/pages/123',connectionId:'account',version:'7',fetchedAt:1700000000000,body:'Raw first line\nRaw second line\n<script>inert</script>',included:true,partial:false,contentHash:'hash'};
function fixture(){const p=new sandbox.Probe();p.workspaceContext=()=>({details:'manual stays separate',links:['custom:reference'],resources:[]});p.contextRepositoryKey=()=> 'scope';p.remoteContextState=()=>({key:'scope',sources:[snapshot]});p.contextItemCount=()=>2;p.currentGeneratedContext=()=>null;p.generatedContextReady=()=>true;return p;}
for(const provider of ['claude','codex','opencode'])test(`${provider}: full raw included source and provenance survive agent and review builders`,()=>{
 const p=fixture();const agent=p.withWorkspaceContext('Explicit user request');const section=p.workspaceContextSection().join('\n');const review=buildTerminalReview({repository:'fixture',comparison:'working',startRevision:'a'.repeat(40),endRevision:null,files:['src/file.ts'],currentPath:'src/file.ts',notes:'',projectContext:section},'comparison','','professional');
 for(const text of [agent,section,review]){assert.ok(text.includes(snapshot.body),'Raw source bytes must not be rewritten or truncated');assert.ok(text.includes(snapshot.url));assert.ok(text.includes('2023-11-14T22:13:20.000Z'));assert.ok(text.includes('"version":"7"'));}
 assert.equal(p.withWorkspaceContext(agent),agent,'Do not append twice');
});
test('excluded and foreign-scope content never enters prompts',()=>{const p=fixture();for(const state of [{key:'scope',sources:[{...snapshot,included:false}]},{key:'other',sources:[snapshot]}]){p.remoteContextState=()=>state;assert.ok(!p.withWorkspaceContext('request').includes(snapshot.body));assert.ok(!p.workspaceContextSection().join('\n').includes(snapshot.body));}});
test('cache load blocks explicit sends and provides recovery without silent local-only fallback',()=>{const p=fixture();let opened=0,message='';p.remoteContextReady=()=>false;p.reviewMessage={set:(s:string)=>message=s};p.openContextWorkspace=()=>opened++;assert.equal(p.remotePromptGuard(),false);assert.equal(opened,1);assert.match(message,/Nothing sent/);p.remoteContextReady=()=>true;assert.equal(p.remotePromptGuard(),true);});
test('large included source stays whole for existing private-file review handoff',()=>{const p=fixture();const body='raw content\n'.repeat(12000);p.remoteContextState=()=>({key:'scope',sources:[{...snapshot,body}]});const text=p.withWorkspaceContext('explicit');assert.ok(text.includes(body));assert.ok(text.endsWith('explicit'));});
