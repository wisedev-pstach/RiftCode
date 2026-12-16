import * as fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { RepositorySnapshot } from '../../shared/contracts';
import type * as C from '../../shared/context-workspace';
import { ContextFault, hash, LIMITS, noLinks, readText, relativePath } from './io';
import { describe, layer, signals } from './analysis';
import { GrantStore } from './grants';
import { buildBriefing } from './briefing';
import { load, select, associations, relations, docRef, featureDto, type Doc, type Loaded } from './sources';
export interface ContextService extends C.ContextApi {
    /** Main-only generation bridge; intentionally absent from renderer IPC methods. */
    generationEvidence(input:C.ContextScopedRequest):Promise<C.ContextResult<{sources:{id:string;label:string;body:string}[];resources:NonNullable<C.ContextSource['resource']>[]}>>;
    dispose(): Promise<void>;
}
export interface ContextServiceOptions {
    userData: string;
    getRepository: () => {
        snapshot: RepositorySnapshot;
        epoch: string;
    };
    chooseReference: (kind: 'file' | 'directory') => Promise<string | null>;
    isCurrent?: () => boolean;
}
const attachmentBlockers = new Set(['limit', 'unsafe-source', 'document-read', 'reference-unavailable']);
const id = () => randomUUID();
function object(value: unknown, keys: string[]) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !keys.includes(k)) || keys.some(k => !Object.hasOwn(value, k)))
        throw new ContextFault('invalid', 'Invalid Context request.');
}
function token(value: unknown) {
    if (typeof value !== 'string' || !value.length || value.length > 160 || !/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(value))
        throw new ContextFault('invalid', 'Invalid Context identifier.');
}
export async function createContextService(options: ContextServiceOptions): Promise<ContextService> {
    const root = await fs.realpath(options.getRepository().snapshot.root);
    await noLinks(root);
    const rootStat = await fs.lstat(root);
    let disposed = false;
    const repositoryToken = id();
    const requests = new Map<string, {
        cancelled: boolean;
        done: Promise<unknown>;
    }>();
    let activeScope: C.ContextScope = { repositoryToken, comparisonToken: '' };
    let comparison = '';
    function guard() {
        if (disposed || options.isCurrent?.() === false || path.resolve(options.getRepository().snapshot.root) !== root)
            throw new ContextFault('stale', 'Repository lifetime changed.');
    }
    async function checkRoot() {
        guard();
        const s = await fs.lstat(root);
        guard();
        if (s.ino !== rootStat.ino || s.dev !== rootStat.dev)
            throw new ContextFault('stale', 'Repository directory changed.');
        await noLinks(root);
        guard();
    }
    // Requests re-check staleness after every filesystem step, thousands of times on a large
    // repository. Snapshots are replaced, never edited in place, so the serialized fingerprint is
    // reused while the same snapshot object and epoch are current instead of being rebuilt per check.
    let fingerprinted: { snapshot: RepositorySnapshot; epoch: string; marks: string; fingerprint: string } | null = null;
    function currentFingerprint() {
        guard();
        const current = options.getRepository();
        // The cheap fields also catch a snapshot edited in place rather than replaced.
        const marks = [current.snapshot.updatedAt, current.snapshot.files.length, current.snapshot.startRevision, current.snapshot.endRevision, current.snapshot.comparisonId].join('|');
        if (fingerprinted?.snapshot !== current.snapshot || fingerprinted.epoch !== current.epoch || fingerprinted.marks !== marks)
            fingerprinted = { snapshot: current.snapshot, epoch: current.epoch, marks, fingerprint: hash(JSON.stringify([current.epoch, current.snapshot])) };
        const fingerprint = fingerprinted.fingerprint;
        if (fingerprint !== comparison) {
            comparison = fingerprint;
            activeScope = { repositoryToken, comparisonToken: id() };
        }
        return { current, fingerprint };
    }
    function capture() {
        const { current, fingerprint } = currentFingerprint();
        return { snap: structuredClone(current.snapshot), scope: { ...activeScope }, fingerprint };
    }
    async function run<T>(input: unknown, keys: string[], work: (ctx: {
        snapshot: RepositorySnapshot;
        scope: C.ContextScope;
        check: () => void;
        issues: C.ContextIssue[];
        onFailure: (cleanup: () => Promise<void>) => void;
    }) => Promise<T>, unscoped = false): Promise<C.ContextResult<T>> {
        const raw = input as C.ContextScopedRequest;
        let requestId = 'invalid';
        try {
            object(input, keys);
            if (typeof raw.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(raw.requestId))
                throw new ContextFault('invalid', 'Invalid Context request identifier.');
            requestId = raw.requestId;
            if (requests.size >= 8)
                throw new ContextFault('unavailable', 'Too many active Context requests.');
            if ('featureId' in (input as object) && (input as C.ContextRequest).featureId !== null)
                token((input as C.ContextRequest).featureId);
            if ('path' in (input as object) && !relativePath((input as {
                path: string;
            }).path))
                throw new ContextFault('invalid', 'Invalid repository file.');
            if (requests.has(requestId))
                throw new ContextFault('invalid', 'Request identifier is already active.');
            const captured = capture();
            if (!unscoped) {
                object(raw.scope, ['repositoryToken', 'comparisonToken']);
                token(raw.scope.repositoryToken);
                token(raw.scope.comparisonToken);
                if (raw.scope.repositoryToken !== captured.scope.repositoryToken || raw.scope.comparisonToken !== captured.scope.comparisonToken)
                    throw new ContextFault('stale', 'Context scope changed.');
            }
            const issues: C.ContextIssue[] = [];
            const entry = { cancelled: false, done: Promise.resolve() as Promise<unknown> };
            const started = Date.now();
            const check = () => {
                guard();
                if (entry.cancelled)
                    throw new ContextFault('cancelled', 'Context request cancelled.');
                if (currentFingerprint().fingerprint !== captured.fingerprint)
                    throw new ContextFault('stale', 'Comparison changed.');
                if (Date.now() - started > LIMITS.deadline)
                    throw new ContextFault('unavailable', 'Context deadline reached; refresh to retry.');
            };
            requests.set(requestId, entry);
            let cleanup: (() => Promise<void>) | undefined;
            const operation = (async () => {
                try {
                    await checkRoot();
                    check();
                    const value = await work({ snapshot: captured.snap, scope: captured.scope, check, issues, onFailure: undo => { cleanup = undo; } });
                    await checkRoot();
                    check();
                    return { ok: true as const, requestId, scope: captured.scope, snapshotId: id(), value, issues };
                }
                catch (error) {
                    await cleanup?.();
                    throw error;
                }
                finally {
                    requests.delete(requestId);
                }
            })();
            entry.done = operation;
            return await operation;
        }
        catch (error) {
            return { ok: false, requestId, code: error instanceof ContextFault ? error.code : 'unavailable', message: error instanceof ContextFault ? error.message : 'Local Context source is unavailable.' };
        }
    }
    const store = await GrantStore.open(options.userData, root, guard);
    let pickerActive = false;
    const documents = new Map<string, Omit<Doc, 'text'>>();
    function register(d: Doc) {
        const { text: _, ...reference } = d;
        documents.set(d.id, reference);
        while (documents.size > 1000)
            documents.delete(documents.keys().next().value!);
    }
    // Every Context method needs the same repository scan, and the panel fires several at once
    // (discover, briefing, file, generation). Concurrent and closely following requests share one
    // scan for an unchanged comparison instead of each walking the checkout again. A repository
    // change replaces the snapshot and therefore the key; an explicit refresh always rescans, and
    // document reads still re-verify each file against its recorded fingerprint.
    let scan: { key: string; started: number; result: Promise<Loaded> } | null = null;
    async function data(snapshot: RepositorySnapshot, scope: C.ContextScope, check: () => void, issues: C.ContextIssue[], fresh = false) {
        const referenceRoots = await store.roots(check);
        check();
        const fingerprint = currentFingerprint().fingerprint;
        const key = JSON.stringify([fingerprint, scope, referenceRoots.map(r => [r.id, r.root, r.file ?? null])]);
        let entry = scan;
        if (fresh || !entry || entry.key !== key || Date.now() - entry.started > LIMITS.scanReuse) {
            // The shared scan outlives the request that started it, so it is fenced by the
            // comparison only; each waiter applies its own cancellation and deadline afterwards.
            const shared = () => {
                if (currentFingerprint().fingerprint !== fingerprint)
                    throw new ContextFault('stale', 'Comparison changed.');
            };
            const created = { key, started: Date.now(), result: load([{ id: repositoryToken, root, label: 'Repository', origin: 'repository', identity: { root: rootStat } }, ...referenceRoots], snapshot, scope, shared) };
            created.result.catch(() => { if (scan === created) scan = null; });
            scan = entry = created;
        }
        const scanned = await entry.result;
        check();
        // Callers append to the catalog and issues, so each request gets its own top-level copies.
        const value: Loaded = { ...scanned, catalog: { ...scanned.catalog, sources: [...scanned.catalog.sources] }, issues: [...scanned.issues] };
        issues.push(...value.issues);
        const currentRoots = await store.roots(check);
        check();
        if (referenceRoots.some(r => !currentRoots.some(c => c.id === r.id)))
            throw new ContextFault('stale', 'Native reference changed during discovery.');
        for (const grant of store.list())
            if (!currentRoots.some(r => r.id === grant.id)) {
                issues.push({ code: 'reference-unavailable', message: 'Rift could not verify the saved file or folder. Select it again in Sources.', sourceId: grant.id });
                value.catalog.sources.push({ id: grant.id, label: grant.label, kind: grant.kind, origin: 'picked-reference', state: 'unavailable', detail: 'Reference is missing, unsafe or replaced. Pick it again to authorize the current object.', resource: { path: grant.path, kind: grant.kind, label: grant.label } });
            }
        for (const d of value.docs)
            register(d);
        if (documents.size > 1000) {
            for (const key of [...documents.keys()].slice(0, documents.size - 1000))
                documents.delete(key);
        }
        return value;
    }
    const service: ContextService = {
        generationEvidence(input) {
            return run(input, ['scope', 'requestId'], async ({ snapshot, scope, check, issues }) => {
                const loaded = await data(snapshot, scope, check, issues);
                const attached = loaded.catalog.sources.filter(source => source.origin === 'picked-reference' && source.resource);
                const ids = new Set(attached.map(source => source.id));
                const docs = loaded.docs.filter(doc => ids.has(doc.sourceId));
                for (const source of attached) {
                    const issue = issues.find(issue => issue.sourceId === source.id && attachmentBlockers.has(issue.code));
                    if (issue?.code === 'reference-unavailable')
                        throw new ContextFault('unavailable', `Rift could not verify “${source.label}”. Select it again in Sources or remove it before analysis.`);
                    if (source.state !== 'readable' || issue)
                        throw new ContextFault('unavailable', `Attached local evidence is unavailable, unsupported or partial. ${source.label}: ${issue?.message ?? source.detail} Refresh, re-pick or remove it in Sources before analysis.`);
                    if (!docs.some(doc => doc.sourceId === source.id))
                        throw new ContextFault('unavailable', `The attachment "${source.label}" has no readable documents. Pick supported text files or remove it before analysis.`);
                }
                if (docs.some(doc => /(^|[/.])(?:secrets?|credentials?|tokens?|private[-_]?keys?|id_rsa|id_ed25519)([/.]|$)/i.test(doc.rel)))
                    throw new ContextFault('unavailable', 'Sensitive/credential-named local evidence cannot be sent to analysis. Remove it from Sources.');
                return {
                    sources: docs.map(doc => ({ id: doc.id, label: 'Local attached content · ' + doc.label, body: doc.text })),
                    resources: attached.flatMap(source => source.resource ? [source.resource] : [])
                };
            });
        },
        discover(input) { return run(input, ['requestId'], async ({ snapshot, scope, check, issues }) => (await data(snapshot, scope, check, issues)).catalog, true); },
        refresh(input) { return run(input, ['scope', 'requestId'], async ({ snapshot, scope, check, issues }) => (await data(snapshot, scope, check, issues, true)).catalog); },
        briefing(input) {
            return run(input, ['scope', 'requestId', 'featureId'], async ({ snapshot, scope, check, issues }) => {
                const loaded = await data(snapshot, scope, check, issues);
                const selected = select(loaded, input.featureId);
                return buildBriefing(loaded, selected, snapshot, check);
            });
        },
        file(input) {
            return run(input, ['scope', 'requestId', 'featureId', 'path'], async ({ snapshot, scope, check, issues }) => {
                const loaded = await data(snapshot, scope, check, issues);
                const selected = select(loaded, input.featureId);
                if (!relativePath(input.path))
                    throw new ContextFault('invalid', 'Invalid repository file.');
                const changed = snapshot.files.find(f => f.path === input.path);
                if (!changed && !loaded.sourceFiles.has(input.path))
                    throw new ContextFault('invalid', 'File is not registered in this comparison.');
                const content = await readText(root, input.path, undefined, check, { root: rootStat });
                const sourceDoc: Doc = { id: hash(JSON.stringify([scope, repositoryToken, input.path, content.fingerprint])), label: input.path, root, rel: input.path, text: content.text, fingerprint: content.fingerprint, identity: { root: rootStat }, sourceId: repositoryToken };
                register(sourceDoc);
                const declarations = describe(input.path, content.text);
                const linked = await associations(selected, input.path, declarations.map(d => d.name), snapshot.files.map(f => f.path), check);
                return { path: input.path, layer: layer(input.path), declarations, typeNames: declarations.map(d => d.name), feature: featureDto(selected), ...linked, short: { what: declarations.map(d => `${d.kind} ${d.name}${d.summary ? `: ${d.summary}` : ''}${d.bases.length ? `; bases: ${d.bases.join(", ")}` : ''}${d.members.length ? `; members: ${d.members.join(", ")}` : ''}`), purpose: linked.stories.length ? linked.stories.map(s => `${s.id}: ${s.title}`) : ['No linked feature evidence.'], place: [`${layer(input.path)} (path heuristic).`], watch: ['Static text analysis is partial, not semantic caller or test proof.'], sources: [docRef(sourceDoc, 1), ...linked.tasks.map(t => t.doc), ...linked.components.map(c => c.doc)] }, relations: await relations(loaded.sourceFiles, input.path, declarations.map(d => d.name), check), signals: signals(changed ?? { path: input.path, status: 'modified', additions: 0, deletions: 0 }) } satisfies C.ContextFile;
            });
        },
        document(input) {
            return run(input, ['scope', 'requestId', 'documentId'], async ({ scope, check }) => {
                token(input.documentId);
                const d = documents.get(input.documentId);
                if (!d || d.id !== hash(JSON.stringify([scope, d.sourceId, d.rel, d.fingerprint])))
                    throw new ContextFault('invalid', 'Unknown document reference.');
                if (d.sourceId !== repositoryToken && !(await store.roots(check)).some(r => r.id === d.sourceId))
                    throw new ContextFault('stale', 'Native reference is unavailable or revoked.');
                const current = await readText(d.root, d.rel, undefined, check, d.identity);
                if (d.sourceId !== repositoryToken && !(await store.roots(check)).some(r => r.id === d.sourceId))
                    throw new ContextFault('stale', 'Native reference changed during reading.');
                if (current.fingerprint !== d.fingerprint) {
                    documents.delete(d.id);
                    throw new ContextFault('stale', 'Document changed; refresh Context before reading current lines.');
                }
                return { id: d.id, label: d.label, content: current.text, format: /\.md$/i.test(d.rel) ? 'markdown' as const : 'text' as const, truncated: false, focusLine: null };
            });
        },
        async chooseReference(input) {
            let ownsPicker = false;
            const result = await run(input, ['scope', 'requestId', 'kind'], async ({ check, onFailure }) => {
                if (!['file', 'directory'].includes(input.kind))
                    throw new ContextFault('invalid', 'Invalid reference kind.');
                if (pickerActive)
                    throw new ContextFault('unavailable', 'A native Context picker is already active.');
                pickerActive = ownsPicker = true;
                const selected = await options.chooseReference(input.kind);
                check();
                await checkRoot();
                check();
                if (selected === null)
                    return null;
                const grant = await store.add(selected, input.kind, check, added => {
                    onFailure(async () => {
                        if (store.list().some(reference => reference.id === added.id))
                            await store.remove(added.id, () => {});
                    });
                });
                check();
                if (!(await store.roots(check, new Set([grant.id]))).some(reference => reference.id === grant.id))
                    throw new ContextFault('stale', 'Native selection changed before publication; select it again.');
                check();
                for (const [requestId, pending] of requests)
                    if (requestId !== input.requestId)
                        pending.cancelled = true;
                return { referenceId: grant.id, label: grant.label, resource: { path: grant.path, kind: grant.kind, label: grant.label } };
            });
            if (ownsPicker)
                pickerActive = false;
            return result;
        },
        forgetReference(input) {
            return run(input, ['scope', 'requestId', 'referenceId'], async ({ check }) => {
                token(input.referenceId);
                await store.remove(input.referenceId, check);
                check();
                for (const [requestId, pending] of requests)
                    if (requestId !== input.requestId)
                        pending.cancelled = true;
                for (const [key, d] of documents)
                    if (d.sourceId === input.referenceId)
                        documents.delete(key);
                return null;
            });
        },
        async cancel(input) {
            object(input, ['requestId']);
            if(typeof input.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(input.requestId))
                throw new ContextFault('invalid', 'Invalid Context request identifier.');
            const pending = requests.get(input.requestId);
            if (pending)
                pending.cancelled = true;
        },
        async dispose() {
            disposed = true;
            for (const r of requests.values())
                r.cancelled = true;
            await Promise.allSettled([...requests.values()].map(r => r.done));
        }
    };
    return service;
}
