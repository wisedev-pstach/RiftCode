// Shared scratch-only fixture; intentionally registers no tests.
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { createContextService } from '../src/main/context/service';
import type { RepositorySnapshot } from '../src/shared/contracts';
async function fixture() {
    const base = await fs.mkdtemp(path.join(process.env.TMPDIR!, 'context-'));
    const root = path.join(base, 'repo');
    await fs.mkdir(root);
    const snapshot: RepositorySnapshot = { root, name: 'fixture', branch: 'work', baseBranch: null, targetBranch: null, targetBranches: [], comparisonId: 'working-tree', comparisonLabel: 'Working tree', startRevision: 'abc', endRevision: null, includeUntracked: true, comparisons: [], files: [{ path: 'src/Widget.ts', status: 'modified', additions: 8, deletions: 2 }], additions: 8, deletions: 2, updatedAt: 1 };
    await fs.mkdir(path.join(root, 'src'));
    await fs.writeFile(path.join(root, 'src/Widget.ts'), 'export const limit = 3;\nexport class Widget {}');
    const service = await createContextService({ userData: path.join(base, 'data'), getRepository: () => ({ snapshot, epoch: 'one' }), chooseReference: async () => null });
    return { base, root, snapshot, service, async close() {
            await service.dispose();
            await fs.rm(base, { recursive: true, force: true });
        } };
}
export { fixture };
