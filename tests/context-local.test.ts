import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { createContextService } from '../src/main/context/service';
import type { RepositorySnapshot } from '../src/shared/contracts';
import { fixture } from './context-fixture.test';
test('generic no-context review provides declarations and authoritative change facts', async () => {
    const f = await fixture();
    try {
        const c = await f.service.discover({ requestId: 'discover' });
        assert.equal(c.ok, true);
        if (!c.ok)
            return;
        assert.deepEqual(c.value.features, []);
        assert.equal(c.value.selectedFeatureId, null);
        const b = await f.service.briefing({ scope: c.scope, requestId: 'brief', featureId: null });
        assert.equal(b.ok, true);
        if (b.ok) {
            assert.equal(b.value.totals.changed, 1);
            assert.equal(b.value.signals.files[0].changeLines, 10);
        }
        const v = await f.service.file({ scope: c.scope, requestId: 'file', featureId: null, path: 'src/Widget.ts' });
        assert.equal(v.ok, true);
        if (v.ok) {
            assert.equal(v.value.declarations.find(d => d.name === 'limit')?.kind, 'value');
            assert.match(v.value.short.purpose.join(' '), /No linked feature evidence/);
            assert.equal(v.value.signals.tests, null);
        }
    }
    finally {
        await f.close();
    }
});
test('ordinary markdown and SpecKit documents are readable with task story requirement provenance', async () => {
    const f = await fixture();
    try {
        await fs.writeFile(path.join(f.root, 'README.md'), '# Overview\nA local library.');
        await fs.mkdir(path.join(f.root, 'specs/change'), { recursive: true });
        await fs.writeFile(path.join(f.root, 'specs/change/tasks.md'), '## Phase 1: User Story 1 – Widgets\n- [ ] T001 [US1] Implement `src/Widget.ts`\n## Requirement coverage\n| FR-001 | T001 |');
        await fs.writeFile(path.join(f.root, 'specs/change/spec.md'), '### User Story 1 – Widgets (Priority: P1)\nUsers create widgets.\n- **FR-001**: Create a widget.');
        const c = await f.service.discover({ requestId: 'catalog' });
        assert(c.ok);
        assert.equal(c.value.features.length, 1);
        assert(c.value.sources.some(s => s.label === 'README.md'));
        const v = await f.service.file({ requestId: 'mapped', scope: c.scope, featureId: c.value.features[0].id, path: 'src/Widget.ts' });
        assert(v.ok);
        assert.equal(v.value.tasks[0].matchedOn, 'path');
        assert.equal(v.value.tasks[0].doc.line, 2);
        assert.equal(v.value.stories[0].id, 'US1');
        assert.equal(v.value.requirements[0].id, 'FR-001');
        const b = await f.service.briefing({ requestId: 'docs', scope: c.scope, featureId: null });
        assert(b.ok);
        assert(b.value.documents.some(d => d.label === 'README.md'));
        const doc = await f.service.document({ requestId: 'read', scope: c.scope, documentId: b.value.documents.find(d => d.label === 'README.md')!.id });
        assert(doc.ok);
        assert.match(doc.value.content, /local library/);
        await fs.writeFile(path.join(f.root, 'README.md'), 'changed');
        const stale = await f.service.document({ requestId: 'stale-doc', scope: c.scope, documentId: doc.value.id });
        assert.equal(stale.ok, false);
        if (!stale.ok)
            assert.equal(stale.code, 'stale');
        const invalid = await f.service.file({ requestId: 'invalid-feature', scope: c.scope, featureId: 'unknown', path: 'src/Widget.ts' });
        assert.equal(invalid.ok, false);
    }
    finally {
        await f.close();
    }
});
