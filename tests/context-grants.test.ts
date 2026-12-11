import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { createContextService } from '../src/main/context/service';
import { fixture } from './context-fixture.test';
test('native file grants persist, read current contents, revoke and never authorize renderer paths', async () => {
    const f = await fixture();
    await f.service.dispose();
    const picked = path.join(f.base, 'overview.txt');
    await fs.writeFile(picked, 'A generic overview');
    const options = { userData: path.join(f.base, 'data'), getRepository: () => ({ snapshot: f.snapshot, epoch: 'one' }), chooseReference: async () => picked };
    let service = await createContextService(options);
    try {
        const c = await service.discover({ requestId: 'first' });
        assert(c.ok);
        const p = await service.chooseReference({ scope: c.scope, requestId: 'pick', kind: 'file' });
        assert(p.ok && p.value);
        assert.equal(p.value.resource.path, picked);
        await service.dispose();
        service = await createContextService(options);
        const reopened = await service.discover({ requestId: 'reopen' });
        assert(reopened.ok);
        assert(reopened.value.sources.some(s => s.origin === 'picked-reference'));
        const b = await service.briefing({ scope: reopened.scope, requestId: 'brief', featureId: null });
        assert(b.ok);
        const ref = b.value.documents.find(d => d.label === 'overview.txt');
        assert(ref);
        const d = await service.document({ scope: reopened.scope, requestId: 'doc', documentId: ref.id });
        assert(d.ok);
        assert.equal(d.value.content, 'A generic overview');
        await fs.writeFile(picked, 'Updated overview');
        const changed = await service.refresh({ scope: reopened.scope, requestId: 'refresh' });
        assert(changed.ok);
        const b2 = await service.briefing({ scope: changed.scope, requestId: 'brief2', featureId: null });
        assert(b2.ok);
        const ref2 = b2.value.documents.find(d => d.label === 'overview.txt');
        assert(ref2 && ref2.id !== ref.id);
        const forgotten = await service.forgetReference({ scope: changed.scope, requestId: 'forget', referenceId: p.value.referenceId });
        assert(forgotten.ok);
        const denied = await service.document({ scope: changed.scope, requestId: 'denied', documentId: ref2.id });
        assert.equal(denied.ok, false);
        await service.dispose();
        service = await createContextService(options);
        const end = await service.discover({ requestId: 'end' });
        assert(end.ok);
        assert(!end.value.sources.some(s => s.origin === 'picked-reference'));
    }
    finally {
        await service.dispose();
        await f.close();
    }
});
test('userData inside checkout is rejected without artifacts', async () => {
    const f = await fixture();
    try {
        await assert.rejects(createContextService({ userData: path.join(f.root, 'private'), getRepository: () => ({ snapshot: f.snapshot, epoch: 'one' }), chooseReference: async () => null }));
        assert.equal(await fs.stat(path.join(f.root, 'private')).then(() => true, () => false), false);
    }
    finally {
        await f.close();
    }
});
