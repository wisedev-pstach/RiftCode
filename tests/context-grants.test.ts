import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { GrantStore } from '../src/main/context/grants';
import { hash } from '../src/main/context/io';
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
        const repeated = await service.chooseReference({ scope: c.scope, requestId: 'repick', kind: 'file' });
        assert(repeated.ok);
        assert.deepEqual(repeated.value, p.value);
        await service.dispose();
        const grantFile = path.join(options.userData, 'context-local', `grants-${hash(await fs.realpath(f.root))}.json`);
        const grants = JSON.parse(await fs.readFile(grantFile, 'utf8'));
        assert.equal(grants.length, 1);
        await fs.writeFile(grantFile, JSON.stringify([grants[0], { ...grants[0], id: randomUUID() }]));
        service = await createContextService(options);
        const reopened = await service.discover({ requestId: 'reopen' });
        assert(reopened.ok);
        assert.equal(reopened.value.sources.filter(s => s.resource).length, 1);
        const evidence = await service.generationEvidence({ scope: reopened.scope, requestId: 'evidence' });
        assert(evidence.ok);
        assert.deepEqual(evidence.value.sources.map(source => source.body), ['A generic overview']);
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

test('PR grant repair leaves external, replaced and linked files unavailable', {skip: process.getuid === undefined}, async () => {
    const f = await fixture();
    try {
        await f.service.dispose();
        const userData = path.join(f.base, 'data');
        const cache = path.join(userData, 'devops-context');
        const external = path.join(f.base, 'pull-request-41-0123456789abcdef.md');
        const replaced = path.join(cache, 'pull-request-42-0123456789abcdef.md');
        const linked = path.join(cache, 'pull-request-43-0123456789abcdef.md');
        await fs.mkdir(cache, {mode: 0o700});
        for (const file of [external, replaced, linked])
            await fs.writeFile(file, 'Originally granted evidence', {mode: 0o600});
        const check = () => {};
        const store = await GrantStore.open(userData, f.root, check);
        const grants = [];
        for (const file of [external, replaced, linked]) {
            const grant = await store.add(file, 'file', check);
            grants.push({...grant, dev: grant.dev + 1});
        }
        const manifest = path.join(userData, 'context-local', `grants-${hash(f.root)}.json`);
        await fs.writeFile(manifest, JSON.stringify(grants));
        await fs.rename(replaced, replaced + '.old');
        await fs.writeFile(replaced, 'Replacement evidence', {mode: 0o600});
        await fs.link(linked, linked + '.alias');

        const reopened = await GrantStore.open(userData, f.root, check);
        assert.deepEqual(await reopened.roots(check), []);
        assert.deepEqual(reopened.list(), grants);
        assert.deepEqual(JSON.parse(await fs.readFile(manifest, 'utf8')), grants);
    }
    finally {
        await f.close();
    }
});

test('re-picking after a device change restores the folder across restarts and repairs legacy duplicates', async () => {
    const f = await fixture();
    await f.service.dispose();
    const userData = path.join(f.base, 'data');
    const folder = path.join(f.base, 'Prospect');
    const manifest = path.join(userData, 'context-local', `grants-${hash(f.root)}.json`);
    const check = () => {};
    try {
        await fs.mkdir(folder);
        await fs.writeFile(path.join(folder, 'design.md'), '# Design');
        const initial = await GrantStore.open(userData, f.root, check);
        const first = await initial.add(folder, 'directory', check);
        const stale = {...first, dev: first.dev + 1};
        await fs.writeFile(manifest, JSON.stringify([stale]));
        const store = await GrantStore.open(userData, f.root, check);
        assert.deepEqual(await store.roots(check), []);
        const current = await store.add(folder, 'directory', check);
        assert.notEqual(current.id, stale.id);
        assert.deepEqual(JSON.parse(await fs.readFile(manifest, 'utf8')), [current]);
        for (const grants of [[stale, current], [current, stale], [current]]) {
            await fs.writeFile(manifest, JSON.stringify(grants));
            const service = await createContextService({userData, getRepository: () => ({snapshot:f.snapshot,epoch:'one'}), chooseReference:async()=>null});
            try {
                const catalog = await service.discover({requestId:'discover'});
                assert(catalog.ok);
                const evidence = await service.generationEvidence({scope:catalog.scope, requestId:'prepare'});
                assert(evidence.ok);
                assert.deepEqual(evidence.value.sources.map(source => source.body), ['# Design']);
                assert.deepEqual(JSON.parse(await fs.readFile(manifest,'utf8')), [current]);
            } finally { await service.dispose(); }
        }
    } finally { await f.close(); }
});
