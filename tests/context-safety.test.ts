import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fixture } from './context-fixture.test';
import { createContextService } from '../src/main/context/service';
import { loadRepository } from '../src/main/git';
const exec = promisify(execFile);
test('unsafe documents metadata and paths never become read authority', async () => {
    const f = await fixture();
    try {
        await fs.writeFile(path.join(f.base, 'private.txt'), 'outside secret');
        await fs.symlink(path.join(f.base, 'private.txt'), path.join(f.root, 'linked.md'));
        await fs.link(path.join(f.base, 'private.txt'), path.join(f.root, 'hard.md'));
        await fs.writeFile(path.join(f.root, 'binary.md'), Buffer.from([0, 1, 2]));
        await fs.writeFile(path.join(f.root, 'big.md'), 'x'.repeat(1024 * 1024 + 1));
        await exec('mkfifo', [path.join(f.root, 'pipe.md')]);
        await fs.mkdir(path.join(f.root, '.fer/bad'), { recursive: true });
        await fs.writeFile(path.join(f.root, '.fer/bad/state.json'), JSON.stringify({ specDir: '../', title: 'bad' }));
        const c = await f.service.discover({ requestId: 'c' });
        assert(c.ok);
        assert(c.issues.length > 0);
        assert(!JSON.stringify(c).includes('outside secret'));
        assert(!JSON.stringify(c).includes(f.base));
        assert(!c.value.sources.some(s => /linked|hard|binary|big|pipe/.test(s.label)));
        for (const p of ['../private.txt', '/etc/passwd', '.git/config', 'src\\Widget.ts', 'src/../src/Widget.ts']) {
            const r = await f.service.file({ scope: c.scope, requestId: 'path' + Math.random().toString(16).slice(2), featureId: null, path: p });
            assert.equal(r.ok, false);
        }
        const invalid = await f.service.briefing({ ...{ scope: c.scope, requestId: 'spoof', featureId: null }, stats: [] } as never);
        assert(!invalid.ok && invalid.code === 'invalid');
    }
    finally {
        await f.close();
    }
});
test('native picker cancellation lifetime and admission quotas are scoped', { timeout: 20000 }, async () => {
    const f = await fixture();
    await f.service.dispose();
    let current = true;
    let release!: (p: string | null) => void;
    let entered!: () => void;
    const started = new Promise<void>(resolve => entered = resolve);
    const file = path.join(f.base, 'picked.txt');
    await fs.writeFile(file, 'safe');
    const service = await createContextService({ userData: path.join(f.base, 'data'), getRepository: () => ({ snapshot: f.snapshot, epoch: 'one' }), isCurrent: () => current, chooseReference: async () => { entered(); return new Promise(resolve => release = resolve); } });
    try {
        const c = await service.discover({ requestId: 'c' });
        assert(c.ok);
        const pending = service.chooseReference({ scope: c.scope, requestId: 'pick', kind: 'file' });
        await started;
        const second = await service.chooseReference({ scope: c.scope, requestId: 'pick2', kind: 'file' });
        assert(!second.ok);
        await service.cancel({ requestId: 'pick' });
        release(file);
        const cancelled = await pending;
        assert(!cancelled.ok && cancelled.code === 'cancelled');
        const requests = Array.from({ length: 20 }, (_, i) => service.discover({ requestId: `load${i}` }));
        const results = await Promise.all(requests);
        assert(results.some(r => !r.ok && r.code === 'unavailable'));
        f.snapshot.updatedAt++;
        const stale = await service.briefing({ scope: c.scope, requestId: 'old', featureId: null });
        assert(!stale.ok && stale.code === 'stale');
        current = false;
        const old = await service.discover({ requestId: 'old-root' });
        assert(!old.ok && old.code === 'stale');
    }
    finally {
        release?.(null);
        await service.dispose();
        await f.close();
    }
});
test('real Git comparison feeds authoritative stats; dirty source edits refresh at same HEAD', async () => {
    const f = await fixture();
    try {
        await exec('git', ['-c', 'init.defaultBranch=main', '-c', 'init.templateDir=', 'init', f.root]);
        await exec('git', ['-C', f.root, 'add', '.']);
        await exec('git', ['-C', f.root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'core.hooksPath=/dev/null', 'commit', '-m', 'fixture']);
        await fs.writeFile(path.join(f.root, 'src/Widget.ts'), 'export class Widget { value = 1; }\n');
        Object.assign(f.snapshot, await loadRepository(f.root, 'working-tree'));
        const c = await f.service.discover({ requestId: 'c' });
        assert(c.ok);
        const v = await f.service.file({ scope: c.scope, requestId: 'f', featureId: null, path: 'src/Widget.ts' });
        assert(v.ok);
        assert.equal(v.value.signals.changeLines, f.snapshot.files[0].additions + f.snapshot.files[0].deletions);
        await fs.writeFile(path.join(f.root, 'src/Widget.ts'), 'export class Replacement {}\n');
        const fresh = await f.service.file({ scope: c.scope, requestId: 'fresh', featureId: null, path: 'src/Widget.ts' });
        assert(fresh.ok);
        assert.deepEqual(fresh.value.typeNames, ['Replacement']);
    }
    finally {
        await f.close();
    }
});
