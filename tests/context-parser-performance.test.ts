import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mask, describe } from '../src/main/context/analysis';
import { parseTasks, parseSpec } from '../src/main/context/spec';
import { associations, type FeatureData } from '../src/main/context/sources';

// Each ordinary fixture runs in an isolated 128 MiB child. A stuck synchronous
// parser cannot delay the parent timer or leave a worker running after failure.
function boundedFixture(mode: 'comment' | 'coverage' | 'limits') {
    const script = String.raw`
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {createContextService} from ${JSON.stringify(new URL('../src/main/context/service.ts', import.meta.url).href)};
const mode = ${JSON.stringify(mode)};
const base = await fs.mkdtemp(path.join(process.env.TMPDIR, 'context-parser-performance-'));
const root = path.join(base, 'repo');
await fs.mkdir(path.join(root, 'src'), {recursive:true});
const source = mode === 'comment' ? 'export class Widget {}\n' + '/* unfinished comment\n'.repeat(30000) : 'export class Widget {}\n';
await fs.writeFile(path.join(root, 'src/Widget.ts'), source);
await fs.writeFile(path.join(root, 'src/Use.ts'), 'const a: Widget = new Widget();\n');
if (mode !== 'comment') {
 await fs.mkdir(path.join(root, 'specs/demo'), {recursive:true});
 await fs.writeFile(path.join(root, 'specs/demo/tasks.md'), '## Phase 1: User Story 1 – Widgets\n**Goal**: Keep widgets\n- [ ] T001 [US1] Implement \u0060src/Widget.ts\u0060\n## Requirement coverage\n' + '| FR-001–FR-500 | T001–T500 |\n'.repeat(200));
 if (mode === 'limits') {
  await fs.writeFile(path.join(root, 'specs/demo/tasks.md'), Array.from({length:501}, (_, i) => '- [ ] T' + String(i + 1).padStart(3, '0') + ' Implement \u0060src/Widget.ts\u0060').join('\n') + '\n## Requirement coverage\n| FR-001–FR-500 | T001–T500 |');
 }
 await fs.writeFile(path.join(root, 'specs/demo/spec.md'), '### User Story 1 – Widgets (Priority: P1)\nKeep widgets.\n- **FR-001**: Keep widget names.\n- **FR-500**: Keep widget behavior.\n');
 if (mode === 'limits') await fs.writeFile(path.join(root,'specs/demo/spec.md'), Array.from({length:201}, (_, i) => '- **FR-' + String(i+1).padStart(3,'0') + '**: Widget behavior.').join('\n'));
}
const snapshot = {root,name:'scratch',branch:'demo',baseBranch:null,targetBranch:null,targetBranches:[],comparisonId:'working-tree',comparisonLabel:'Working tree',startRevision:'abc',endRevision:null,includeUntracked:true,comparisons:[],files:[{path:'src/Widget.ts',status:'modified',additions:1,deletions:0}],additions:1,deletions:0,updatedAt:1};
const service = await createContextService({userData:path.join(base,'data'),getRepository:()=>({snapshot,epoch:'one'}),chooseReference:async()=>null});
try {
 const start = performance.now();
 const catalog = await service.discover({requestId:'discover'}); assert(catalog.ok);
 const input = {scope:catalog.scope,featureId:catalog.value.selectedFeatureId};
 const file = await service.file({...input,requestId:'file',path:'src/Widget.ts'}); assert(file.ok, JSON.stringify(file));
 assert.deepEqual(file.value.typeNames, ['Widget']);
 assert.equal(file.value.relations.incoming.length, 1);
 assert.equal(file.value.relations.incoming[0].line, 1);
 const briefing = await service.briefing({...input,requestId:'briefing'}); assert(briefing.ok, JSON.stringify(briefing));
 if (mode === 'coverage') {
  assert.deepEqual(file.value.requirements.map(r=>[r.id,r.via,r.doc.line]), [['FR-001',['T001'],3],['FR-500',['T001'],4]]);
  assert.equal(file.value.tasks[0].doc.line, 3);
  assert.equal(file.value.stories[0].id, 'US1');
  assert.equal(briefing.value.totals.mapped, 1);
  assert.equal(briefing.value.groups[0].kind, 'phase');
 }
 if (mode === 'limits') {
  assert.equal(file.value.tasks.length, 500);
  assert.equal(file.value.requirements.length, 200);
  assert(file.value.requirements.every(r => r.via.length === 500 && new Set(r.via).size === 500));
  assert(file.issues.some(i => i.code === 'limit' && /partial/.test(i.message)));
  assert(briefing.issues.some(i => i.code === 'limit' && /unknown/.test(i.message)));
  assert.equal(briefing.value.totals.mapped, 1);
 }
 console.log(JSON.stringify({mode,sourceBytes:Buffer.byteLength(source),milliseconds:performance.now()-start,requirements:file.value.requirements.length}));
} finally { await service.dispose(); await fs.rm(base,{recursive:true,force:true}); }
`;
    const result = spawnSync(process.execPath, ['--max-old-space-size=128', '--import', 'tsx', '--input-type=module', '-e', script], { cwd: new URL('..', import.meta.url), timeout: 3500, encoding: 'utf8', maxBuffer: 1024 * 1024 });
    assert.equal(result.error, undefined, `${mode}: ${result.error}; ${result.stdout}; ${result.stderr}`);
    assert.equal(result.status, 0, `${mode}: ${result.stdout}; ${result.stderr}`);
    console.log(result.stdout.trim());
}

test('Context.file and briefing finish a moderate incomplete source comment', () => boundedFixture('comment'));
test('Context.file and briefing join repeated ordinary coverage rows without materializing a cross product', () => boundedFixture('coverage'));

test('Context.file bounds task and requirement output and reports partial at limits', () => boundedFixture('limits'));

test('coverage rows and expanded IDs have set semantics and bounded counts', () => {
    const rows = '## Requirement coverage\n' + '| FR-001–FR-500, FR-001–FR-500 | T001–T500, T001–T500 |\n'.repeat(200);
    const parsed = parseTasks(rows);
    assert.equal(parsed.coverage.length, 1);
    assert.equal(parsed.coverage[0].requirements.length, 500);
    assert.equal(parsed.coverage[0].tasks.length, 500);
    assert.equal(new Set(parsed.coverage[0].tasks).size, 500);
    assert.equal(parsed.coverage[0].requirements.at(-1), 'FR-500');
});

test('mask preserves UTF-16 columns and line endings for ordinary source literals', () => {
    const literals = [
        '// Widget 😀\r\n', '/* Widget 😀\r\nWidget */',
        String.raw`"Widget \" still a string"`, String.raw`'Widget \' still a string'`,
        '`Widget \\` still a template\nWidget`', '@"Widget ""still verbatim""\r\nWidget"',
    ];
    for (const literal of literals) {
        const prefix = 'const before = 1; ';
        const suffix = '\nexport class After {}';
        const original = prefix + literal + suffix;
        const clean = mask(original);
        assert.equal(clean, prefix + literal.replace(/[^\r\n]/g, ' ') + suffix, literal);
        assert.equal(clean.length, original.length);
        assert.deepEqual(describe('After.ts', original).map(d => d.name), ['After']);
    }
    assert.deepEqual(describe('After.ts', 'const s = ""; export class After {}\nconst t = "tail";').map(d => d.name), ['After']);
});

test('unfinished comments and strings hide trailing declaration-like text', () => {
    for (const unfinished of ['/*', '//', '"', "'", '`', '@"']) {
        const source = 'export class Visible {}\n' + unfinished + ' export class Hidden {}';
        assert.deepEqual(describe('sample.ts', source).map(d => d.name), ['Visible']);
    }
});

test('modest comment and repeated-row scaling stays bounded while preserving results', async () => {
    const times: {rows: number; maskMs: number; joinMs: number}[] = [];
    for (const rows of [50, 200]) {
        const start = performance.now();
        const source = 'export class Widget {}\n' + '/* incomplete comment\n'.repeat(rows * 50);
        assert.equal(mask(source).indexOf('incomplete'), -1);
        const maskMs = performance.now() - start;
        const text = '- [ ] T001 Implement \u0060src/Widget.ts\u0060\n## Requirement coverage\n' + '| FR-001–FR-500 | T001–T500 |\n'.repeat(rows);
        const feature: FeatureData = { id:'feature',key:'demo',title:'Demo',branch:null,docs:[
            {id:'tasks',label:'tasks',root:'unused',rel:'tasks.md',text,fingerprint:'tasks',sourceId:'repo'},
            {id:'spec',label:'spec',root:'unused',rel:'spec.md',text:'- **FR-500**: Keep names.',fingerprint:'spec',sourceId:'repo'},
        ]};
        const joinStart = performance.now();
        const linked = await associations(feature, 'src/Widget.ts', ['Widget'], ['src/Widget.ts', 'src/Widget.ts'], () => {});
        const joinMs = performance.now() - joinStart;
        assert.deepEqual(linked.requirements.map(r=>r.via), [['T001']]);
        assert.equal(linked.tasks[0].fileCount, 1);
        times.push({rows,maskMs,joinMs});
    }
    // Absolute allowance plus broad scaling slack avoids microbenchmark noise.
    assert(times[1].maskMs < times[0].maskMs * 8 + 100);
    assert(times[1].joinMs < times[0].joinMs * 8 + 100);
    assert(times.every(t => t.maskMs < 1000 && t.joinMs < 1000));
    console.log(JSON.stringify({scaling:times}));
});

test('association budgets are shared across documents and keep unique selected task membership', async () => {
    const docs = Array.from({length:2}, (_, part) => {
        const text = Array.from({length:300}, (_, i) => `- [ ] T${String(part * 300 + i + 1).padStart(3, '0')} Implement \u0060src/Widget.ts\u0060`).join('\n') + '\n## Requirement coverage\n| FR-001–FR-500 | T001–T500 |';
        const spec = Array.from({length:150}, (_, i) => `- **FR-${String(part * 150 + i + 1).padStart(3,'0')}**: Widget behavior.`).join('\n');
        return [
            {id:`tasks${part}`,label:'tasks',root:'unused',rel:`${part}/tasks.md`,text,fingerprint:'tasks',sourceId:'repo'},
            {id:`spec${part}`,label:'spec',root:'unused',rel:`${part}/spec.md`,text:spec,fingerprint:'spec',sourceId:'repo'},
        ];
    }).flat();
    const feature: FeatureData = {id:'feature',key:'demo',title:'Demo',branch:null,docs};
    const linked = await associations(feature, 'src/Widget.ts', ['Widget'], ['src/Widget.ts'], () => {});
    assert.equal(linked.tasks.length, 500);
    assert.equal(linked.requirements.length, 200);
    assert(linked.requirements.every(r => r.via.length === 500 && new Set(r.via).size === 500));
    assert.equal(linked.requirements[150].doc.id, 'spec1');
    assert.equal(linked.requirements[150].doc.line, 1);
});

test('parser limits bound total ranges, coverage rows and tasks and expose partial evidence', () => {
    const taskLines = Array.from({length:501}, (_, i) => `- [ ] T${i + 1} Implement \u0060src/Widget.ts\u0060`).join('\n');
    const parsed = parseTasks(taskLines + '\n## Requirement coverage\n' + '| FR-001–FR-500, FR-501–FR-999 | T001–T500, T501–T999 |');
    assert.equal(parsed.tasks.length, 500);
    assert.equal(parsed.coverage[0].requirements.length, 500);
    assert.equal(parsed.coverage[0].tasks.length, 500);
    assert.equal(parsed.limited, true);
    const rows = parseTasks('## Requirement coverage\n' + Array.from({length:501}, (_, i) => `| FR-${i + 1} | T001 |`).join('\n'));
    assert.equal(rows.coverage.length, 500);
    assert.equal(rows.limited, true);
    const spec = parseSpec(Array.from({length:201}, (_, i) => `- **FR-${i + 1}**: behavior`).join('\n'));
    assert.equal(spec.requirements.length, 200);
    assert.equal(spec.limited, true);
});
