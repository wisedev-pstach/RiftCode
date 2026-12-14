import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe } from '../src/main/context/analysis';
import { parseTasks, matchTaskFile } from '../src/main/context/spec';
const exec = promisify(execFile);
test('unsafe numeric coverage ranges terminate without invented mappings', async () => {
    const result = await exec(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `import {parseTasks} from './src/main/context/spec.ts';console.log(parseTasks('## Requirement coverage\\n| FR-9007199254740992–FR-9007199254740992 | T001 |').coverage.length);`], { cwd: process.cwd(), timeout: 10000 });
    assert.equal(result.stdout.trim(), '0');
});
test('C sharp declarations retain record interface summary members and bases', () => {
    const declarations = describe('src/Widget.cs', '/// <summary>Creates widgets.</summary>\npublic class Widget : IWidget\n{\n public string Name { get; init; }\n public void Create() {}\n}\npublic record Result(string Name);\npublic interface IWidget {}');
    assert.equal(declarations[0].summary, 'Creates widgets.');
    assert.deepEqual(declarations[0].bases, ['IWidget']);
    assert(declarations[0].members.includes('Create'));
    assert.equal(declarations[0].properties, 1);
    assert.equal(declarations[1].kind, 'record');
    assert.equal(declarations[2].kind, 'interface');
});
test('task matching handles literal regex punctuation and bounded wildcard paths', () => {
    const task = parseTasks('- [ ] T001 Add `src/[Widget]*.ts`').tasks[0];
    assert.equal(matchTaskFile(task, 'src/[Widget]One.ts', []), 'path');
    assert.equal(matchTaskFile(task, 'src/Other.ts', []), null);
});
