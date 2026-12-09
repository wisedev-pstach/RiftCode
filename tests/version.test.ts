import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const read=(path:string)=>JSON.parse(readFileSync(new URL('../'+path,import.meta.url),'utf8'));
test('candidate version is 0.10.0 across package, lock and display manifest',()=>{
 assert.equal(read('package.json').version,'0.10.0');
 assert.equal(read('package-lock.json').version,'0.10.0');
 assert.equal(read('package-lock.json').packages[''].version,'0.10.0');
 assert.equal(read('version.json').version,'0.10.0');
});
test('production updater recognizes the candidate above old release and preview',()=>{
 const source=readFileSync(new URL('../src/main/index.ts',import.meta.url),'utf8');
 const ast=ts.createSourceFile('index.ts',source,ts.ScriptTarget.Latest,true);
 const names=['versionParts','isNewerVersion'];
 const functions=ast.statements.filter((node):node is ts.FunctionDeclaration=>ts.isFunctionDeclaration(node)&&!!node.name&&names.includes(node.name.text));
 assert.equal(functions.length,2);
 const compiled=ts.transpileModule(functions.map(node=>node.getText(ast)).join('\n'),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 const newer=vm.runInNewContext(compiled+'\nisNewerVersion') as (candidate:string,current:string)=>boolean;
 const version=read('version.json').version;
 assert.equal(newer(version,'0.7.3'),true);
 assert.equal(newer(version,'0.8.0'),true);
 assert.equal(newer(version,'0.8.1'),true);
 assert.equal(newer(version,'0.8.2'),true);
 for(const prior of ['0.8.3','0.8.5','0.9.0','0.9.1']) {
  assert.equal(newer(version,prior),true,`${prior} must upgrade to ${version}`);
  assert.equal(newer(prior,version),false,`${version} must not downgrade to ${prior}`);
 }
 assert.equal(newer('0.10.0','0.10.0'),false);
 assert.equal(newer('0.10.0','0.10.1'),false);
 assert.ok(readFileSync(new URL('../README.md',import.meta.url),'utf8').includes('version-0.10.0-'));
 assert.equal(newer(version,version),false);
 assert.equal(newer('0.7.3',version),false);
 assert.ok(source.includes('https://raw.githubusercontent.com/wisedev-pstach/RiftCode/main/version.json'));
 assert.ok(source.includes('https://raw.githubusercontent.com/wisedev-pstach/RiftCode/main/install.ps1'));
 assert.ok(source.includes('https://raw.githubusercontent.com/wisedev-pstach/RiftCode/main/install.sh'));
});
