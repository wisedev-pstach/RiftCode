import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { LIMITS } from '../src/main/context/io';
import { createContextService, type ContextService } from '../src/main/context/service';
import type { RepositorySnapshot } from '../src/shared/contracts';

test('complete native attachment remains usable beside ordinary repository feature-adapter notices', async () => {
    const base = await mkdtemp(join(tmpdir(), 'local-evidence-notice-'));
    let local: ContextService | undefined;
    try {
        const repo = join(base, 'repo'), policy = join(base, 'policy.md');
        await mkdir(join(repo, 'specs/feature'), { recursive: true });
        await writeFile(join(repo, 'specs/feature/spec.md'), '# Feature\n## User Story 1\nReadable repository feature.\n');
        const body = 'SYNTHETIC_POLICY: keep all provided context.\n';
        await writeFile(policy, body);
        const snapshot = { root: repo, branch: 'main', files: [], comparisonId: 'working' } as unknown as RepositorySnapshot;
        local = await createContextService({ userData: join(base, 'data'), getRepository: () => ({ snapshot, epoch: 'fixture' }), chooseReference: async () => policy });
        const found = await local.discover({ requestId: 'discover' });
        assert.ok(found.ok);
        assert.ok(found.issues.some(i => i.code === 'analysis-partial' && !i.sourceId));
        const picked = await local.chooseReference({ scope: found.scope, requestId: 'pick', kind: 'file' });
        assert.ok(picked.ok && picked.value);
        const evidence = await local.generationEvidence({ scope: found.scope, requestId: 'evidence' });
        assert.ok(evidence.ok, !evidence.ok ? evidence.message : '');
        assert.deepEqual(evidence.value.sources.map(s => s.body), [body]);
        assert.deepEqual(evidence.value.resources.map(r => r.path), [policy]);
        assert.ok(evidence.issues.some(i => i.code === 'analysis-partial'));
    } finally {
        await local?.dispose();
        await rm(base, { recursive: true, force: true });
    }
});

test('native picked folder includes supported code bodies alongside documents', async () => {
    const base = await mkdtemp(join(tmpdir(), 'local-evidence-folder-'));
    let local: ContextService | undefined;
    try {
        const repo = join(base, 'repo'), folder = join(base, 'attachment');
        await mkdir(repo);
        await mkdir(folder);
        const bodies = ['SYNTHETIC_FOLDER_POLICY: retain support code.\n', 'export const support = "SYNTHETIC_SUPPORT_CODE";\n'];
        await writeFile(join(folder, 'policy.md'), bodies[0]);
        await writeFile(join(folder, 'support.ts'), bodies[1]);
        const snapshot = { root: repo, branch: 'main', files: [], comparisonId: 'working' } as unknown as RepositorySnapshot;
        local = await createContextService({ userData: join(base, 'data'), getRepository: () => ({ snapshot, epoch: 'fixture' }), chooseReference: async () => folder });
        const found = await local.discover({ requestId: 'discover' });
        assert.ok(found.ok);
        const picked = await local.chooseReference({ scope: found.scope, requestId: 'pick', kind: 'directory' });
        assert.ok(picked.ok && picked.value);
        const evidence = await local.generationEvidence({ scope: found.scope, requestId: 'evidence' });
        assert.ok(evidence.ok, !evidence.ok ? evidence.message : '');
        assert.deepEqual(evidence.value.sources.map(s => s.body).sort(), bodies.sort());
        assert.deepEqual(evidence.value.resources.map(r => r.path), [folder]);
        assert.deepEqual(evidence.issues, []);
    } finally {
        await local?.dispose();
        await rm(base, { recursive: true, force: true });
    }
});

for (const limit of ['candidate', 'metadata'] as const) {
    test(`repository ${limit} limits leave the attachment budget available`, async () => {
        const base = await mkdtemp(join(tmpdir(), 'local-evidence-budget-'));
        let local: ContextService | undefined;
        try {
            const repo = join(base, 'repo'), folder = join(base, 'attachment');
            await mkdir(repo);
            await mkdir(folder);
            const count = limit === 'candidate' ? LIMITS.candidates + 1 : LIMITS.documents + 1;
            const extension = limit === 'candidate' ? 'bin' : 'md';
            for (let start = 0; start < count; start += 64)
                await Promise.all(Array.from({ length: Math.min(64, count - start) }, (_, index) =>
                    writeFile(join(repo, `entry-${start + index}.${extension}`), '# Repository document\n')));
            const body = '# Attached notes\n';
            await writeFile(join(folder, 'notes.md'), body);
            const snapshot = { root: repo, branch: 'main', files: [], comparisonId: 'working' } as unknown as RepositorySnapshot;
            local = await createContextService({ userData: join(base, 'data'), getRepository: () => ({ snapshot, epoch: 'fixture' }), chooseReference: async () => folder });
            const found = await local.discover({ requestId: 'discover' });
            assert.ok(found.ok, !found.ok ? found.message : '');
            const picked = await local.chooseReference({ scope: found.scope, requestId: 'pick', kind: 'directory' });
            assert.ok(picked.ok && picked.value);
            const referenceId = picked.value.referenceId;
            const evidence = await local.generationEvidence({ scope: found.scope, requestId: 'evidence' });
            assert.ok(evidence.ok, !evidence.ok ? evidence.message : '');
            assert.deepEqual(evidence.value.sources.map(source => source.body), [body]);
            assert.ok(evidence.issues.some(issue => issue.code === 'limit' && issue.sourceId === found.scope.repositoryToken));
            assert.ok(!evidence.issues.some(issue => issue.sourceId === referenceId));
        } finally {
            await local?.dispose();
            await rm(base, { recursive: true, force: true });
        }
    });
}

for (const hazard of ['binary', 'oversized', 'symlink', 'sensitive'] as const) {
    test(`native folder code evidence still blocks ${hazard} omissions or content`, async () => {
        const base = await mkdtemp(join(tmpdir(), 'local-evidence-hazard-'));
        let local: ContextService | undefined;
        try {
            const repo = join(base, 'repo'), folder = join(base, 'attachment');
            await mkdir(repo);
            await mkdir(folder);
            await writeFile(join(folder, 'policy.md'), 'SYNTHETIC_SAFE_POLICY\n');
            if (hazard === 'binary') await writeFile(join(folder, 'support.ts'), Buffer.from([0, 1, 2]));
            if (hazard === 'oversized') await writeFile(join(folder, 'support.ts'), Buffer.alloc(1024 * 1024 + 1, 65));
            if (hazard === 'symlink') {
                await writeFile(join(base, 'outside.ts'), 'SYNTHETIC_OUTSIDE_CONTENT');
                await symlink(join(base, 'outside.ts'), join(folder, 'support.ts'));
            }
            if (hazard === 'sensitive') await writeFile(join(folder, 'credentials.ts'), 'export const synthetic = true;');
            const snapshot = { root: repo, branch: 'main', files: [], comparisonId: 'working' } as unknown as RepositorySnapshot;
            local = await createContextService({ userData: join(base, 'data'), getRepository: () => ({ snapshot, epoch: 'fixture' }), chooseReference: async () => folder });
            const found = await local.discover({ requestId: 'discover' });
            assert.ok(found.ok);
            const picked = await local.chooseReference({ scope: found.scope, requestId: 'pick', kind: 'directory' });
            assert.ok(picked.ok && picked.value);
            const evidence = await local.generationEvidence({ scope: found.scope, requestId: 'evidence' });
            assert.ok(!evidence.ok);
            assert.equal(evidence.code, 'unavailable');
            assert.match(evidence.message, hazard === 'sensitive' ? /Sensitive\/credential/ : /unavailable, unsupported or partial/);
            if (hazard !== 'sensitive')
                assert.match(evidence.message, /attachment: /);
        } finally {
            await local?.dispose();
            await rm(base, { recursive: true, force: true });
        }
    });
}
