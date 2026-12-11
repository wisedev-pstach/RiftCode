import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import config from '../playwright.config';
const source=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('default UI suite excludes the isolated Context harness but the UI command runs both',()=>{
 const scripts=JSON.parse(source('package.json')).scripts;
 const ignored=Array.isArray(config.testIgnore)?config.testIgnore:[config.testIgnore];
 assert.ok(ignored.includes('**/context-workspace.spec.ts'));
 assert.ok(ignored.includes('**/remote-context.spec.ts'));
 assert.match(scripts['test:ui'],/test:remote-context-ui/);
 assert.match(scripts['test:ui'],/test:briefing-ui/);
 assert.match(scripts['test:ui'],/test:hydration-ui/);
 assert.match(scripts['test:ui'],/test:context-ui/);
 assert.match(scripts['test:context-ui'],/tests\/context-harness\/vite\.config\.ts/);
 assert.match(scripts['test:context-ui'],/tests\/context-harness\/playwright\.config\.ts/);
});
test('Context harness paths and browser selection are portable rather than hosted-instance absolute paths',()=>{
 for(const path of ['tests/context-harness/playwright.config.ts','tests/context-harness/vite.config.ts','tests/fixtures/context-workspace.ts','tests/ui/context-workspace.spec.ts']){
  assert.doesNotMatch(source(path),/\/opt\/(?:data|hermes)\//,path);
 }
 assert.match(source('tests/context-harness/playwright.config.ts'),/CHROMIUM_EXECUTABLE/);
});
