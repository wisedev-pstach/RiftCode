import * as fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
export const LIMITS = { text: 1024 * 1024, json: 128 * 1024, documents: 200, metadataBytes: 10 * 1024 * 1024, candidates: 10000, sourceBytes: 50 * 1024 * 1024, depth: 20, deadline: 30000, scanReuse: 15000, grants: 20 } as const;
export class ContextFault extends Error {
    constructor(public code: 'invalid' | 'stale' | 'cancelled' | 'unavailable', message: string) { super(message); }
}
export const hash = (text: string) => createHash('sha256').update(text).digest('hex');
// Windows scanners and sync clients can briefly hold a read or rename lock.
// Retry only local filesystem work, never a provider request or Git mutation.
export async function withFileLockRetry<T>(operation: () => Promise<T>, guard: () => void | Promise<void> = () => {}, platform = process.platform): Promise<T> {
    for (let attempt = 0; ; attempt++) {
        // Callers check before starting. Revalidate after each wait.
        if (attempt > 0) await guard();
        try { return await operation(); }
        catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (platform !== 'win32' || attempt >= 5 || !['EBUSY', 'EPERM', 'EACCES'].includes(code ?? ''))
                throw error;
            await new Promise(resolve => setTimeout(resolve, 25 * 2 ** attempt));
        }
    }
}

/**
 * Flush a directory entry after an atomic rename. Windows cannot flush a directory handle
 * (open or fsync is refused) and makes the rename durable itself, so the refusal is ignored there only.
 */
/**
 * Remove an owned temporary directory without letting cleanup fail the work it served.
 * On Windows a directory stays locked while a just-finished child process that used it as its
 * working directory is still exiting, so a refused removal is retried briefly, then finished in
 * the background. Elsewhere the first attempt succeeds and nothing changes.
 */
export async function removeScratch(directory: string): Promise<void> {
    try {
        await fs.rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
    }
    catch {
        void fs.rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 }).catch(error => {
            console.warn(`Temporary files could not be removed and remain at ${directory}:`, error instanceof Error ? error.message : error);
        });
    }
}
export async function syncDirectory(directory: string): Promise<void> {
    try {
        const handle = await fs.open(directory, constants.O_RDONLY);
        try {
            await handle.sync();
        }
        finally {
            await handle.close();
        }
    }
    catch (error) {
        if (process.platform !== 'win32' || !['EPERM', 'EISDIR', 'EACCES', 'EINVAL'].includes((error as NodeJS.ErrnoException).code ?? ''))
            throw error;
    }
}
export function inside(root: string, target: string) {
    const rel = path.relative(root, target);
    return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}
export function relativePath(value: unknown): value is string {
    if (typeof value !== 'string' || !value.length || value.length > 1024 || /[\x00-\x1f\x7f\\:]/.test(value) || path.isAbsolute(value))
        return false;
    const denied = new Set(['.git', 'node_modules', '.env', '.ssh', '.aws', '.azure', '.local', '.cache', 'dist', 'app-out', 'release']);
    return value.split('/').every(p => p !== '' && p !== '.' && p !== '..' && !/[. ]$/.test(p) && !denied.has(p.toLowerCase()) && !p.toLowerCase().startsWith('.env.') && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p));
}
export async function noLinks(root: string, relative = '') {
    if (relative && !relativePath(relative))
        throw new ContextFault('invalid', 'Unsafe local path.');
    const absolute = path.resolve(root, ...(relative ? relative.split('/') : []));
    const anchor = path.parse(absolute).root;
    const parts = path.relative(anchor, absolute).split(path.sep);
    let current = anchor;
    for (const part of parts.filter(Boolean)) {
        current = path.join(current, part);
        const s = await fs.lstat(current);
        if (s.isSymbolicLink() || (!s.isDirectory() && !s.isFile()) || (s.isFile() && s.nlink !== 1))
            throw new ContextFault('unavailable', 'Unsafe filesystem object.');
    }
    const real = await fs.realpath(path.join(root, relative));
    if (!inside(root, real))
        throw new ContextFault('unavailable', 'Local path escaped its authorization.');
    return real;
}
export function same(a: {
    dev: number;
    ino: number;
    size: number;
    mtimeMs: number;
    ctimeMs: number;
}, b: {
    dev: number;
    ino: number;
    size: number;
    mtimeMs: number;
    ctimeMs: number;
}) { return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs; }
export interface ReadIdentity {
    root?: {
        dev: number;
        ino: number;
    };
    file?: {
        dev: number;
        ino: number;
    };
}
export async function readText(root: string, rel: string, max: number = LIMITS.text, guard: () => void = () => { }, identity: ReadIdentity = {}) {
    async function checkIdentity() {
        const current = await fs.lstat(root);
        guard();
        if (identity.root && (current.dev !== identity.root.dev || current.ino !== identity.root.ino))
            throw new ContextFault('stale', 'Authorized source root changed.');
    }
    await checkIdentity();
    guard();
    const target = await noLinks(root, rel);
    guard();
    const before = await fs.lstat(target);
    if (!before.isFile() || before.nlink !== 1 || before.size > max)
        throw new ContextFault('unavailable', 'Local file is unsafe or exceeds its size limit.');
    const handle = await withFileLockRetry(() => fs.open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0)), guard);
    try {
        guard();
        const stat = await handle.stat();
        if (!same(before, stat) || !stat.isFile() || stat.nlink !== 1)
            throw new ContextFault('stale', 'Local file changed during inspection.');
        await noLinks(root, rel);
        const confirmed = await fs.lstat(target);
        guard();
        if (!same(stat, confirmed))
            throw new ContextFault('stale', 'Local file changed before reading.');
        await checkIdentity();
        if (identity.file && (stat.dev !== identity.file.dev || stat.ino !== identity.file.ino))
            throw new ContextFault('stale', 'Authorized file changed.');
        const bytes = Buffer.alloc(stat.size + 1);
        let read = 0;
        while (read < bytes.length) {
            guard();
            const n = await handle.read(bytes, read, bytes.length - read, read);
            if (!n.bytesRead)
                break;
            read += n.bytesRead;
        }
        guard();
        const after = await handle.stat();
        await noLinks(root, rel);
        const named = await fs.lstat(target);
        await checkIdentity();
        guard();
        if (read !== stat.size || !same(stat, after) || !same(stat, named))
            throw new ContextFault('stale', 'Local file changed during reading.');
        let text: string;
        try {
            text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, read));
        }
        catch {
            throw new ContextFault('unavailable', 'Only UTF-8 text is supported.');
        }
        if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text))
            throw new ContextFault('unavailable', 'Binary content is reference-only.');
        return { text, fingerprint: hash(text), size: read };
    }
    finally {
        await handle.close();
    }
}
export const documentExtension = (p: string) => /\.(md|markdown|txt)$/i.test(p);
export const codeExtension = (p: string) => /\.(cs|ts|tsx|js|jsx|mjs|cjs)$/i.test(p);
export const supported = (p: string) => documentExtension(p) || codeExtension(p);
export interface WalkResult {
    files: string[];
    limited: boolean;
    issues: string[];
}
export async function walk(root: string, guard: () => void, budget = { candidates: 0, bytes: 0 }): Promise<WalkResult> {
    if (budget.candidates >= LIMITS.candidates)
        return { files: [], limited: true, issues: [] };
    const files: string[] = [];
    const issues: string[] = [];
    let limited = false;
    async function visit(rel: string, depth: number) {
        guard();
        if (depth > LIMITS.depth) {
            limited = true;
            return;
        }
        let entries;
        try {
            const location = await noLinks(root, rel);
            guard();
            entries = await fs.opendir(location);
        }
        catch {
            issues.push('A local directory is unavailable or unsafe.');
            return;
        }
        try {
            for await (const entry of entries) {
                guard();
                if (budget.candidates >= LIMITS.candidates) {
                    limited = true;
                    break;
                }
                budget.candidates++;
                const p = rel ? `${rel}/${entry.name}` : entry.name;
                if (!relativePath(p))
                    continue;
                if (entry.isSymbolicLink()) {
                    issues.push('A symbolic link was excluded.');
                    continue;
                }
                if (entry.isDirectory())
                    await visit(p, depth + 1);
                else if (entry.isFile() && (supported(p) || entry.name === 'state.json' || p === '.fer/ACTIVE')) {
                    try {
                        await noLinks(root, p);
                        const stat = await fs.lstat(path.join(root, p));
                        guard();
                        if (stat.size > LIMITS.text || budget.bytes + stat.size > LIMITS.sourceBytes) {
                            limited = true;
                            continue;
                        }
                        budget.bytes += stat.size;
                        files.push(p);
                    }
                    catch {
                        issues.push('An unsafe or unavailable file was excluded.');
                    }
                }
                else if (!entry.isFile())
                    issues.push('A special filesystem object was excluded.');
                if (budget.candidates >= LIMITS.candidates) {
                    limited = true;
                    break;
                }
                if (budget.candidates % 64 === 0)
                    await new Promise<void>(resolve => setImmediate(resolve));
            }
        }
        catch (error) {
            if (error instanceof ContextFault)
                throw error;
            issues.push('A directory changed during discovery.');
        }
    }
    await visit('', 0);
    return { files, limited, issues: [...new Set(issues)] };
}
