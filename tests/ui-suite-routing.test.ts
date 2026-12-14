import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';
const require=createRequire(import.meta.url);
const root=new URL('../',import.meta.url);
function config(path:string):any {
 const source=readFileSync(new URL(path,root),'utf8');
 const sandbox:any={exports:{},process,require:(name:string)=>name==='@playwright/test'?{defineConfig:(value:any)=>value}:require(name)};
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,sandbox);
 return sandbox.exports.default;
}
const scripts=JSON.parse(readFileSync(new URL('package.json',root),'utf8')).scripts;
test('canonical browser suite excludes instrumentation-dependent context and remote specs',()=>{
 const canonical=config('playwright.config.ts');
 const ignore=[canonical.testIgnore].flat();
 for(const spec of ['context-workspace.spec.ts','remote-context.spec.ts'])assert.ok(ignore.includes('**/'+spec),`${spec} must run only with its instrumented harness`);
});
test('canonical browser observation budget is explicit without overriding assertion or application deadlines',()=>{
 const canonical=config('playwright.config.ts');
 assert.equal(canonical.timeout,90000);
 assert.equal(canonical.expect?.timeout,undefined);
 assert.equal(canonical.workers,1);
});
test('normal UI command preserves canonical, context, remote, semantic and hydration coverage with their own builds',()=>{
 assert.match(scripts['test:ui'],/npm run build\s*&&\s*playwright test(?:\s*&&|$)/);
 const routes=[['context-ui','context-harness','context-workspace.spec.ts'],['remote-context-ui','remote-context-harness','remote-context.spec.ts'],['briefing-ui','briefing-harness','briefing-redesign.spec.ts'],['hydration-ui','briefing-harness','**/hydration*.spec.ts'],['git-ui','git-harness','git-controls.spec.ts']];
 for(const [script,harness,match] of routes){
  assert.ok(scripts['test:ui'].includes(`npm run test:${script}`),`${script} must not be dropped`);
  const command=scripts[`test:${script}`];assert.ok(command,script);
  assert.ok(command.includes(`vite build --config tests/${harness}/vite.config.ts`),`${script} needs its own build`);
  const path=script==='hydration-ui'?`tests/${harness}/hydration.config.ts`:`tests/${harness}/playwright.config.ts`;
  assert.ok(command.includes(`playwright test --config ${path}`),`${script} must use ${path}`);
  assert.ok([config(path).testMatch].flat().includes(match),`${script} must run ${match}`);
 }
});
test('normal UI command includes lifecycle and native tab-activity browser coverage',()=>{
 assert.ok(scripts['test:ui'].includes('npm run test:activity-ui'));
 assert.match(scripts['test:activity-ui'],/vite build --config tests\/tab-activity-harness\/vite\.config\.ts/);
 assert.match(scripts['test:activity-ui'],/playwright test --config tests\/tab-activity-harness\/playwright\.config\.ts/);
 assert.deepEqual(Array.from(config('tests/tab-activity-harness/playwright.config.ts').testMatch),['tab-activity.spec.ts','native-activity.spec.ts','visible-orbit.spec.ts']);
});
