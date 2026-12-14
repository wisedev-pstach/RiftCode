import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { fixture } from './context-fixture.test';
import { createContextService } from '../src/main/context/service';
import {load} from '../src/main/context/sources';
test('document caps report partial discovery, not a fabricated empty catalog', async () => {
    const f = await fixture();
    try {
        const c = await f.service.discover({ requestId: 'c' });
        assert(c.ok);
        await fs.mkdir(path.join(f.root, 'docs'));
        await Promise.all(Array.from({ length: 205 }, (_, i) => fs.writeFile(path.join(f.root, 'docs', `note-${i}.md`), `# Note ${i}`)));
        // Isolate the actual 200-document cap from the independently tested
        // service deadline: overloaded CI is allowed to reach that deadline.
        const loaded=await load([{id:c.scope.repositoryToken,root:f.root,label:'Repository',origin:'repository'}],f.snapshot,c.scope,()=>{});
        assert.equal(loaded.catalog.sources.length,200);
        assert.equal(loaded.docs.length,200);
        assert(loaded.issues.some(i=>i.code==='limit'));
    }
    finally {
        await f.close();
    }
});
test('root replacement and cross-service scopes cannot reuse old document capabilities', async () => {
    const f = await fixture();
    let other;
    try {
        await fs.writeFile(path.join(f.root, 'readme.md'), 'owned');
        const c = await f.service.discover({ requestId: 'c' });
        assert(c.ok);
        other = await createContextService({ userData: path.join(f.base, 'data'), getRepository: () => ({ snapshot: f.snapshot, epoch: 'one' }), chooseReference: async () => null });
        const cross = await other.briefing({ scope: c.scope, requestId: 'cross', featureId: null });
        assert(!cross.ok && cross.code === 'stale');
        await fs.rename(f.root, path.join(f.base, 'old-repo'));
        await fs.mkdir(f.root);
        const stale = await f.service.discover({ requestId: 'replaced' });
        assert(!stale.ok && stale.code === 'stale');
    }
    finally {
        await other?.dispose();
        await f.close();
    }
});
test('dispose waits for pending picker and stale completion never persists its grant', async () => {
    const f = await fixture();
    await f.service.dispose();
    let release!: (p: string | null) => void;
    let entered!: () => void;
    const started = new Promise<void>(r => entered = r);
    const selected = path.join(f.base, 'selected.md');
    await fs.writeFile(selected, 'picked');
    const options = { userData: path.join(f.base, 'data'), getRepository: () => ({ snapshot: f.snapshot, epoch: 'one' }), chooseReference: async () => { entered(); return new Promise<string | null>(r => release = r); } };
    const s = await createContextService(options);
    try {
        const c = await s.discover({ requestId: 'c' });
        assert(c.ok);
        const p = s.chooseReference({ scope: c.scope, requestId: 'p', kind: 'file' });
        await started;
        let disposed = false;
        const done = s.dispose().then(() => disposed = true);
        await new Promise(r => setImmediate(r));
        assert.equal(disposed, false);
        release(selected);
        await done;
        const result = await p;
        assert(!result.ok && result.code === 'stale');
        const reopened = await createContextService({ ...options, chooseReference: async () => null });
        try {
            const r = await reopened.discover({ requestId: 'reopened' });
            assert(r.ok);
            assert(!r.value.sources.some(x => x.origin === 'picked-reference'));
        }
        finally {
            await reopened.dispose();
        }
    }
    finally {
        release?.(null);
        await s.dispose();
        await f.close();
    }
});
test('explicit directory grants do not follow symlinks and replacement requires a new picker', async () => {
    const f = await fixture();
    await f.service.dispose();
    const selected = path.join(f.base, 'references');
    await fs.mkdir(selected);
    await fs.writeFile(path.join(selected, 'design.md'), '# Design');
    await fs.symlink(f.root, path.join(selected, 'escape'));
    const s = await createContextService({ userData: path.join(f.base, 'data'), getRepository: () => ({ snapshot: f.snapshot, epoch: 'one' }), chooseReference: async () => selected });
    try {
        const c = await s.discover({ requestId: 'c' });
        assert(c.ok);
        const p = await s.chooseReference({ scope: c.scope, requestId: 'p', kind: 'directory' });
        assert(p.ok && p.value);
        const r = await s.refresh({ scope: c.scope, requestId: 'r' });
        assert(r.ok);
        assert(r.value.sources.some(x => x.label.endsWith('design.md')));
        assert(!r.value.sources.some(x => x.label.includes('Widget')));
        await fs.rename(selected, selected + '-old');
        await fs.mkdir(selected);
        await fs.writeFile(path.join(selected, 'replacement.md'), 'not authorized');
        const replaced = await s.refresh({ scope: c.scope, requestId: 'replacement' });
        assert(replaced.ok);
        assert(replaced.issues.some(x => x.code === 'reference-unavailable'));
        assert(!replaced.value.sources.some(x => x.label.includes('replacement.md')));
    }
    finally {
        await s.dispose();
        await f.close();
    }
});
