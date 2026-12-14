import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { fixture } from './context-fixture.test';
test('FER associations retain complete comparison groups without arbitrary Part chunks or semantic document dumps', async () => {
    const f = await fixture();
    try {
        await fs.mkdir(path.join(f.root, '.fer/sample/context'), { recursive: true });
        await fs.mkdir(path.join(f.root, 'specs/sample'), { recursive: true });
        await fs.writeFile(path.join(f.root, '.fer/sample/state.json'), JSON.stringify({ title: 'Widget behavior', specDir: 'specs/sample', branch: 'work' }));
        await fs.writeFile(path.join(f.root, 'specs/sample/tasks.md'), '## Phase 1: User Story 1 – Widgets\n**Goal**: Review widget contract\n- [ ] T001 [US1] Implement `src/Widget.ts`');
        await fs.writeFile(path.join(f.root, '.fer/sample/context/architecture.md'), '# Components\n- `Widget`: creates widgets\n```mermaid\nflowchart LR\nW[Widget] --> S[Store]\nclick W "https://example.test"\n```');
        f.snapshot.files = Array.from({ length: 45 }, (_, i) => ({ path: i === 0 ? 'src/Widget.ts' : `src/Other${i}.ts`, status: 'modified' as const, additions: 2, deletions: 1 }));
        const c = await f.service.discover({ requestId: 'c' });
        assert(c.ok);
        const fer = c.value.features.find(x => x.title === 'Widget behavior');
        assert(fer);
        const b = await f.service.briefing({ requestId: 'b', scope: c.scope, featureId: fer.id });
        assert(b.ok);
        assert.equal(b.value.totals.mapped, 1);
        assert(b.value.groups.some(g => g.kind === 'phase' && g.steps.some(s => s.path === 'src/Widget.ts')));
        assert.equal(b.value.groups.length, 2);
        assert(b.value.groups.every(g => !/\bPart \d+\b/.test(g.title)));
        assert.equal(b.value.summary, null, 'documents are evidence, not agent-authored understanding');
        const placements = b.value.groups.flatMap(g => g.steps.map(s => s.path));
        assert.equal(new Set(placements).size, 45);
        assert.equal(placements.length, 45);
        assert(b.value.chains.length > 0, JSON.stringify({ catalog: c, docs: b.value.documents, issues: b.issues }));
        const v = await f.service.file({ requestId: 'f', scope: c.scope, featureId: fer.id, path: 'src/Widget.ts' });
        assert(v.ok);
        assert.equal(v.value.components[0].name, 'Widget');
        assert.equal(v.value.chains[0].edges.length, 1);
        assert(v.value.short.sources.length > 0);
    }
    finally {
        await f.close();
    }
});
test('text references are unique by path name line and mask ordinary comments and strings', async () => {
    const f = await fixture();
    try {
        await fs.writeFile(path.join(f.root, 'src/Use.ts'), '// Widget\nconst text = "Widget";\nconst a: Widget = new Widget();\nconst b: Widget = a;');
        const c = await f.service.discover({ requestId: 'c' });
        assert(c.ok);
        const v = await f.service.file({ requestId: 'f', scope: c.scope, featureId: null, path: 'src/Widget.ts' });
        assert(v.ok);
        assert.equal(v.value.relations.method, 'text-reference');
        assert.equal(v.value.relations.incoming.length, 2);
        assert.deepEqual(v.value.relations.incoming.map(r => r.line), [3, 4]);
        assert.equal(v.value.signals.references, null);
    }
    finally {
        await f.close();
    }
});
