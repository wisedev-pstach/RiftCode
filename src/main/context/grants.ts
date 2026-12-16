import * as fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ContextFault, withFileLockRetry, hash, inside, LIMITS, noLinks, readText } from './io';
import type { AuthorizedRoot } from './sources';
export interface Grant {
    id: string;
    path: string;
    kind: 'file' | 'directory';
    dev: number;
    ino: number;
    label: string;
}

function sameGrant(a: Grant, b: Pick<Grant, 'path' | 'kind' | 'dev' | 'ino'>): boolean {
    return a.path === b.path && a.kind === b.kind && a.dev === b.dev && a.ino === b.ino;
}

const DEVOPS_CACHE_FILE = /^pull-request-\d+-[a-f0-9]{16}\.md$/;

/** macOS can assign a different device number after rebooting with the same cache files. */
async function repairDevOpsGrant(grant: Grant, directory: string, device: number, uid: number): Promise<Grant> {
    if (grant.dev === device || grant.kind !== 'file' || !DEVOPS_CACHE_FILE.test(grant.label) ||
        grant.path !== path.join(directory, grant.label))
        return grant;
    try {
        const target = await noLinks(directory, grant.label);
        const cache = await fs.lstat(directory);
        const file = await fs.lstat(target);
        if (cache.isDirectory() && cache.uid === uid && cache.dev === device && (cache.mode & 0o077) === 0 &&
            file.isFile() && file.uid === uid && file.dev === device && file.ino === grant.ino &&
            file.nlink === 1 && (file.mode & 0o077) === 0)
            return { ...grant, dev: device };
    }
    catch {
        // A missing or unsafe cache file still requires user action.
    }
    return grant;
}

export class GrantStore {
    private grants: Grant[] = [];
    private serial = Promise.resolve();
    private identity: {
        dev: number;
        ino: number;
    } | null = null;
    private constructor(private directory: string, private repository: string, private file: string) { }
    static async open(userData: string, repository: string, check: () => void) {
        const target = path.resolve(userData);
        if (!path.isAbsolute(userData) || inside(repository, target))
            throw new ContextFault('invalid', 'Context storage must be outside the checkout.');
        let ancestor = target;
        while (true) {
            try {
                await fs.lstat(ancestor);
                break;
            }
            catch (error) {
                if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
                    throw error;
                const parent = path.dirname(ancestor);
                if (parent === ancestor)
                    throw error;
                ancestor = parent;
            }
        }
        await noLinks(ancestor);
        check();
        const realAncestor = await fs.realpath(ancestor);
        if (inside(repository, realAncestor))
            throw new ContextFault('invalid', 'Context storage must be outside the checkout.');
        await fs.mkdir(target, { recursive: true, mode: 0o700 });
        check();
        await noLinks(target);
        const directory = path.join(target, 'context-local');
        await fs.mkdir(directory, { mode: 0o700 }).catch(async (error) => {
            if (error.code !== 'EEXIST')
                throw error;
        });
        check();
        await noLinks(directory);
        const stat = await fs.lstat(directory);
        if (!stat.isDirectory() || (process.platform !== 'win32' && (stat.mode & 0o077) !== 0))
            throw new ContextFault('unavailable', 'Context storage is not private.');
        const file = `grants-${hash(repository)}.json`;
        const store = new GrantStore(directory, repository, file);
        store.identity = { dev: stat.dev, ino: stat.ino };
        try {
            const r = await readText(directory, file, LIMITS.json, check, {root:stat});
            const data: unknown = JSON.parse(r.text);
            if (!Array.isArray(data) || data.length > LIMITS.grants)
                throw new Error('shape');
            // NTFS file IDs are 64-bit and often exceed the safe-integer range; fs.Stats reports them as
            // the nearest double, which survives JSON unchanged and still compares equal to a later stat.
            for (const row of data) {
                if (!row || typeof row !== 'object' || Object.keys(row).sort().join(',') !== 'dev,id,ino,kind,label,path' || typeof row.id !== 'string' || !/^[\w-]{1,128}$/.test(row.id) || typeof row.path !== 'string' || !path.isAbsolute(row.path) || row.path.length > 4096 || /[\x00-\x1f]/.test(row.path) || !['file', 'directory'].includes(row.kind) || !Number.isInteger(row.dev) || !Number.isInteger(row.ino) || typeof row.label !== 'string' || row.label !== path.basename(row.path))
                    throw new Error('shape');
                if (!store.grants.some(grant => sameGrant(grant, row)))
                    store.grants.push(row as Grant);
            }
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
                throw new ContextFault('unavailable', 'Context grant store is unsafe or malformed.');
        }
        check();
        const uid = process.getuid?.();
        let repaired = store.grants;
        if (uid !== undefined) {
            const cacheDirectory = path.join(target, 'devops-context');
            repaired = await Promise.all(store.grants.map(grant => repairDevOpsGrant(grant, cacheDirectory, stat.dev, uid)));
            check();
        }
        // Older versions appended a new authorization when an existing path was
        // picked again. Only retire duplicates if one saved identity still matches.
        const duplicates = repaired.filter((grant, i) => repaired.some((other, j) =>
            i !== j && grant.path === other.path && grant.kind === other.kind));
        for (const grant of duplicates) {
            if (!repaired.includes(grant)) continue;
            try {
                const stat = await fs.lstat(await noLinks(grant.path));
                if (stat.dev !== grant.dev || stat.ino !== grant.ino ||
                    (grant.kind === 'file' ? !stat.isFile() : !stat.isDirectory())) continue;
                repaired = repaired.filter(other => other === grant || other.path !== grant.path || other.kind !== grant.kind);
            } catch {
                // Missing or unsafe paths still require an explicit picker selection.
            }
            check();
        }
        if (repaired.length !== store.grants.length || repaired.some((grant, index) => grant !== store.grants[index]))
            await store.write(repaired, check);
        return store;
    }
    async assert(check: () => void) {
        check();
        await noLinks(this.directory);
        const stat = await fs.lstat(this.directory);
        check();
        if (stat.dev !== this.identity?.dev || stat.ino !== this.identity.ino)
            throw new ContextFault('stale', 'Context storage changed.');
    }
    async roots(check: () => void, selectedIds?: ReadonlySet<string>) {
        const roots: AuthorizedRoot[] = [];
        for (const g of this.grants) {
            if (selectedIds && !selectedIds.has(g.id))
                continue;
            check();
            try {
                const target = await noLinks(g.path);
                const stat = await fs.lstat(target);
                check();
                if (stat.dev !== g.dev || stat.ino !== g.ino || (g.kind === 'file' ? !stat.isFile() : !stat.isDirectory()))
                    throw new Error('identity');
                roots.push({ id: g.id, root: g.kind === 'file' ? path.dirname(g.path) : g.path, ...(g.kind === 'file' ? { file: path.basename(g.path) } : {}), label: g.label, origin: 'picked-reference', identity: g.kind === 'directory' ? { root: { dev: g.dev, ino: g.ino } } : { file: { dev: g.dev, ino: g.ino } }, resource: { path: g.path, kind: g.kind, label: g.label } });
            }
            catch {
                check(); /* revoked by replacement: never follow a changed grant */
            }
        }
        return roots;
    }
    list() { return this.grants.map(g => ({ ...g })); }
    private async write(next: Grant[], check: () => void): Promise<void> {
        await this.assert(check);
        const temp = `pending-${randomUUID()}.json`;
        const location = path.join(this.directory, temp);
        let handle: fs.FileHandle | undefined;
        let published = false;
        const previous = this.grants;
        try {
            handle = await fs.open(location, 'wx', 0o600);
            check();
            await handle.writeFile(JSON.stringify(next), 'utf8');
            check();
            await handle.sync();
            await handle.close();
            handle = undefined;
            await withFileLockRetry(async () => {
                await this.assert(check);
                try {
                    const named = await fs.lstat(path.join(this.directory, this.file));
                    if (named.isSymbolicLink() || !named.isFile() || named.nlink !== 1)
                        throw new ContextFault('unavailable', 'Context grant store is unsafe.');
                }
                catch (error) {
                    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
                        throw error;
                }
                check();
                await fs.rename(location, path.join(this.directory, this.file));
            }, check);
            published = true;
            this.grants = next;
            check();
        }
        catch (error) {
            // The serialized writer compensates only its own just-published store
            // when the post-rename lifetime fence fails. Disposal awaits this cleanup.
            if (published) await this.write(previous, () => {});
            throw error;
        }
        finally {
            await handle?.close();
            await fs.unlink(location).catch(() => { });
        }
    }
    private queue<T>(action: () => Promise<T>): Promise<T> {
        const operation = this.serial.then(action);
        this.serial = operation.then(() => { }, () => { });
        return operation;
    }
    add(selected: string, kind: 'file' | 'directory', check: () => void, onAdded?: (grant: Grant) => void) {
        return this.queue(async () => {
            check();
            if (!path.isAbsolute(selected) || selected.length > 4096 || /[\x00-\x1f]/.test(selected))
                throw new ContextFault('invalid', 'Invalid native selection.');
            const canonical = await fs.realpath(selected);
            check();
            await noLinks(canonical);
            const stat = await fs.lstat(canonical);
            check();
            if (kind === 'file' ? !stat.isFile() : !stat.isDirectory())
                throw new ContextFault('invalid', 'Native selection kind changed.');
            const grant: Grant = { id: randomUUID(), path: canonical, kind, dev: stat.dev, ino: stat.ino, label: path.basename(canonical) };
            await this.assert(check);
            const existing = this.grants.find(reference => sameGrant(reference, grant));
            if (existing)
                return existing;
            const retained = this.grants.filter(reference => reference.path !== canonical || reference.kind !== kind);
            if (retained.length >= LIMITS.grants)
                throw new ContextFault('unavailable', 'Local reference limit reached.');
            await noLinks(canonical);
            const final = await fs.lstat(canonical);
            check();
            if (final.dev !== stat.dev || final.ino !== stat.ino)
                throw new ContextFault('stale', 'Native selection changed.');
            await this.write([...retained, grant], check);
            onAdded?.(grant);
            return grant;
        });
    }
    remove(id: string, check: () => void) {
        return this.queue(async () => {
            if (!this.grants.some(g => g.id === id))
                throw new ContextFault('invalid', 'Unknown native reference.');
            await this.write(this.grants.filter(g => g.id !== id), check);
        });
    }
}
