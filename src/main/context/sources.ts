import path from 'node:path';
import type * as C from '../../shared/context-workspace';
import type { RepositorySnapshot } from '../../shared/contracts';
import { ContextFault, documentExtension, codeExtension, hash, LIMITS, readText, relativePath, walk, type ReadIdentity } from './io';
import { ADAPTER_LIMITS, parseTasks, parseSpec, matchTaskFile } from './spec';
import { findComponents, parseMermaid, chainHits } from './architecture';
import { describe, isTest, mask } from './analysis';
export interface AuthorizedRoot {
    id: string;
    root: string;
    file?: string;
    label: string;
    origin: 'repository' | 'picked-reference';
    resource?: C.ContextReferenceSelection['resource'];
    identity?: ReadIdentity;
}
export interface Doc {
    id: string;
    label: string;
    root: string;
    rel: string;
    text: string;
    fingerprint: string;
    sourceId: string;
    identity?: ReadIdentity;
}
export interface FeatureData {
    id: string;
    key: string;
    title: string;
    branch: string | null;
    docs: Doc[];
}
export interface Loaded {
    catalog: C.ContextCatalog;
    docs: Doc[];
    features: FeatureData[];
    sourceFiles: Map<string, string>;
    issues: C.ContextIssue[];
}
export function docRef(d: Doc, line?: number): C.ContextDocumentRef { return { id: d.id, label: d.label, ...(line ? { line } : {}) }; }
export function featureDto(f: FeatureData | null): C.ContextFeature | null { return f ? { id: f.id, title: f.title, branch: f.branch, documents: f.docs.map(d => docRef(d)) } : null; }
export async function load(roots: AuthorizedRoot[], snapshot: RepositorySnapshot, scope: C.ContextScope, check: () => void): Promise<Loaded> {
    const docs: Doc[] = [], features: FeatureData[] = [], sources: C.ContextSource[] = [], issues: C.ContextIssue[] = [];
    const sourceFiles = new Map<string, string>();
    const scanBudget = () => ({ walk: { candidates: 0, bytes: 0 }, metadataBytes: 0, metadataCount: 0 });
    const repositoryBudget = scanBudget();
    const attachmentBudget = scanBudget();
    let sourceBytes = 0;
    let active: string | null = null;
    for (const root of roots) {
        check();
        const budget = root.origin === 'repository' ? repositoryBudget : attachmentBudget;
        const scan = root.file ? { files: [root.file], limited: false, issues: [] } : await walk(root.root, check, budget.walk);
        check();
        if (scan.limited)
            issues.push({ code: 'limit', message: 'Discovery is partial: candidate, byte or depth limit reached.', sourceId: root.id });
        for (const message of scan.issues)
            issues.push({ code: 'unsafe-source', message, sourceId: root.id });
        const rootDocs: Doc[] = [];
        const states = new Map<string, {
            title?: string;
            branch?: string;
            specDir?: string;
        }>();
        for (const rel of scan.files) {
            check();
            if ((documentExtension(rel) || /state\.json$/.test(rel) || rel === ".fer/ACTIVE") && (budget.metadataCount >= LIMITS.documents || budget.metadataBytes >= LIMITS.metadataBytes)) {
                issues.push({ code: 'limit', message: 'Metadata count or byte limit reached; discovery is partial.', sourceId: root.id });
                break;
            }
            if (rel === '.fer/ACTIVE') {
                budget.metadataCount++;
                try {
                    const r = await readText(root.root, rel, Math.min(LIMITS.json, LIMITS.metadataBytes - budget.metadataBytes), check, root.identity);
                    budget.metadataBytes += r.size;
                    if (/^[\w.-]{1,128}\s*$/.test(r.text))
                        active = hash(JSON.stringify([scope, root.id, `.fer/${r.text.trim()}`]));
                    else
                        issues.push({ code: 'metadata', message: 'Invalid active feature marker.' });
                }
                catch {
                    check();
                    issues.push({ code: 'metadata', message: 'Active feature marker unavailable.' });
                }
                continue;
            }
            if (/^\.fer\/[^/]+\/state\.json$/.test(rel)) {
                budget.metadataCount++;
                try {
                    const r = await readText(root.root, rel, Math.min(LIMITS.json, LIMITS.metadataBytes - budget.metadataBytes), check, root.identity);
                    budget.metadataBytes += r.size;
                    if (budget.metadataBytes > LIMITS.metadataBytes)
                        throw new ContextFault('unavailable', 'Metadata byte limit.');
                    const state: unknown = JSON.parse(r.text);
                    if (!state || typeof state !== 'object' || Array.isArray(state) || Object.entries(state).some(([k, v]) => !['feature', 'title', 'branch', 'specDir', 'fo'].includes(k) || typeof v !== 'string' || v.length > 1024))
                        throw new Error('shape');
                    const s = state as {
                        title?: string;
                        branch?: string;
                        specDir?: string;
                    };
                    if (s.specDir && !relativePath(s.specDir))
                        throw new Error('path');
                    states.set(rel.split('/')[1], s);
                }
                catch {
                    check();
                    issues.push({ code: 'metadata', message: 'Feature metadata is malformed, unsafe or unavailable.', sourceId: root.id });
                }
                continue;
            }
            if (!documentExtension(rel) && !((root.file || root.origin === 'picked-reference') && codeExtension(rel))) {
                if (root.origin === 'repository' && codeExtension(rel)) {
                    try {
                        const r = await readText(root.root, rel, undefined, check, root.identity);
                        sourceBytes += r.size;
                        if (sourceBytes > LIMITS.sourceBytes) {
                            issues.push({ code: 'limit', message: 'Static reference index byte limit reached.', sourceId: root.id });
                            break;
                        }
                        sourceFiles.set(rel, r.text);
                    }
                    catch {
                        check();
                        issues.push({ code: 'source-read', message: 'A source file is unsafe, binary, oversized or unavailable.' });
                    }
                }
                continue;
            }
            if (budget.metadataCount >= LIMITS.documents) {
                issues.push({ code: 'limit', message: 'Document count limit reached; documents are partial.', sourceId: root.id });
                break;
            }
            try {
                const r = await readText(root.root, rel, Math.min(LIMITS.text, LIMITS.metadataBytes - budget.metadataBytes), check, root.identity);
                if (budget.metadataBytes + r.size > LIMITS.metadataBytes) {
                    issues.push({ code: 'limit', message: 'Metadata byte limit reached; documents are partial.', sourceId: root.id });
                    break;
                }
                budget.metadataBytes += r.size;
                budget.metadataCount++;
                const d: Doc = { id: hash(JSON.stringify([scope, root.id, rel, r.fingerprint])), label: root.origin === 'repository' ? rel : `${root.label}${root.file ? '' : ` / ${rel}`}`, root: root.root, rel, text: r.text, fingerprint: r.fingerprint, identity: root.identity, sourceId: root.id };
                const adapterText = parserText(d.text);
                if ((path.posix.basename(d.rel) === 'tasks.md' && parseTasks(adapterText).limited) || parseSpec(adapterText).limited)
                    issues.push({ code: 'limit', message: 'Local adapter count/range limit reached; associations are partial and missing links remain unknown.', sourceId: root.id });
                docs.push(d);
                rootDocs.push(d);
                sources.push({ id: d.id, label: d.label, kind: 'file', origin: root.origin, state: 'readable', detail: 'Bounded local UTF-8 text; not fetched or executed.' });
            }
            catch {
                check();
                issues.push({ code: 'document-read', message: 'A local document is unsafe, binary, oversized or unavailable.', sourceId: root.id });
            }
        }
        const featureGroups = new Map<string, Doc[]>();
        for (const d of rootDocs) {
            const spec = d.rel.match(/^(specs\/[^/]+|\.specify\/specs\/[^/]+)\//);
            const fer = d.rel.match(/^\.fer\/([^/]+)\//);
            if (spec)
                featureGroups.set(spec[1], [...(featureGroups.get(spec[1]) ?? []), d]);
            if (fer)
                featureGroups.set(`.fer/${fer[1]}`, [...(featureGroups.get(`.fer/${fer[1]}`) ?? []), d]);
        }
        for (const [key, state] of states) {
            const groupKey = `.fer/${key}`;
            const list = featureGroups.get(groupKey) ?? [];
            if (state.specDir) {
                const prefix = state.specDir + '/';
                list.push(...rootDocs.filter(d => d.rel.startsWith(prefix)));
            }
            featureGroups.set(groupKey, [...new Map(list.map(d => [d.id, d])).values()]);
            if (state.specDir)
                featureGroups.delete(state.specDir);
        }
        for (const [key, list] of featureGroups) {
            const state = key.startsWith('.fer/') ? states.get(key.split('/')[1]) : undefined;
            const title = state?.title ?? path.posix.basename(key);
            features.push({ id: hash(JSON.stringify([scope, root.id, key])), key, title, branch: state?.branch ?? null, docs: list });
        }
        if (root.origin === 'picked-reference')
            sources.push({ id: root.id, label: root.label, kind: root.file ? 'file' : 'directory', origin: root.origin, state: root.file && !rootDocs.length ? 'reference-only' : 'readable', detail: root.file && !rootDocs.length ? 'Attached locally; content is unsupported or unavailable.' : 'Explicit native-selected local source.', resource: root.resource });
    }
    const branch = features.find(f => f.branch === snapshot.branch || f.key.split('/').at(-1) === snapshot.branch);
    const activeFeature = features.find(f => f.id === active);
    const selected = branch ?? activeFeature ?? (features.length === 1 ? features[0] : null);
    if (features.length)
        issues.push({ code: 'analysis-partial', message: 'Local adapters use at most 128 Ki characters, 2000 lines and 2000 characters per line of each document. Results are capped: 500 tasks, 100 stories, 200 requirements/components/decisions, 50 diagrams (200 nodes/400 edges). Coverage is capped at 500 unique rows and 500 unique IDs per cell; joins retain only selected-file task membership (at most 500). Additional evidence is omitted at limits; missing links remain unknown. These are partial local text associations, not semantic proof.' });
    return { catalog: { features: features.map(f => ({ id: f.id, title: f.title, sourceLabel: f.key })), selectedFeatureId: selected?.id ?? null, selectionReason: branch ? 'branch' : activeFeature ? 'active' : selected ? 'single' : 'none', sources }, docs, features, sourceFiles, issues };
}
export function select(data: Loaded, id: string | null) {
    if (id === null)
        return null;
    const f = data.features.find(f => f.id === id);
    if (!f)
        throw new ContextFault('invalid', 'Unknown feature selection.');
    return f;
}
export function parserText(text: string) { return text.slice(0, 128 * 1024).split(/\r?\n/).slice(0, 2000).map(line => line.slice(0, 2000)).join('\n'); }
export async function associations(f: FeatureData | null, p: string, names: string[], allPaths: string[], check: () => void) {
    const tasks: C.ContextTask[] = [], stories: C.ContextStory[] = [], requirements: C.ContextRequirement[] = [], components: C.ContextComponent[] = [], chains: C.ContextChain[] = [], decisions: C.ContextDecision[] = [];
    if (!f)
        return { tasks, stories, requirements, components, chains, decisions };
    const matchedIds = new Set<string>(), storyIds = new Set<string>();
    const coverage: { requirements: Set<string>; tasks: string[] }[] = [];
    const paths = [...new Set(allPaths)];
    for (const d of f.docs) {
        check();
        await new Promise<void>(resolve => setImmediate(resolve));
        check();
        if (path.posix.basename(d.rel) === 'tasks.md') {
            const parsed = parseTasks(parserText(d.text));
            for (const task of parsed.tasks) {
                const matchedOn = matchTaskFile(task, p, names);
                if (!matchedOn || tasks.length >= ADAPTER_LIMITS.tasks)
                    continue;
                matchedIds.add(task.id);
                if (task.story)
                    storyIds.add(task.story);
                tasks.push({ id: task.id, done: task.done, story: task.story, text: task.text, matchedOn, fileCount: paths.filter(other => matchTaskFile(task, other, other === p ? names : []) !== null).length, doc: docRef(d, task.line) });
            }
            for (const c of parsed.coverage) {
                if (coverage.length >= ADAPTER_LIMITS.coverageRows) break;
                coverage.push({ requirements: new Set(c.requirements), tasks: c.tasks });
            }
        }
    }
    // Filter task membership once, after all task documents have been matched.
    // Keep rows as sets: do not materialize requirement × task edges.
    const relevantCoverage = coverage.map(c => ({ requirements: c.requirements, tasks: c.tasks.filter(t => matchedIds.has(t)) })).filter(c => c.tasks.length);
    for (const d of f.docs) {
        check();
        await new Promise<void>(resolve => setImmediate(resolve));
        check();
        const spec = parseSpec(parserText(d.text));
        for (const s of spec.stories)
            if (storyIds.has(s.id) && stories.length < ADAPTER_LIMITS.stories)
                stories.push({ id: s.id, title: s.title, priority: s.priority, summary: s.summary, doc: docRef(d, s.line) });
        for (const r of spec.requirements) {
            if (requirements.length >= ADAPTER_LIMITS.requirements) break;
            const selectedTasks = new Set<string>();
            for (const row of relevantCoverage)
                if (row.requirements.has(r.id))
                    for (const task of row.tasks) selectedTasks.add(task);
            const via = [...selectedTasks];
            if (via.length)
                requirements.push({ id: r.id, text: r.text, via, doc: docRef(d, r.line) });
        }
        for (const c of findComponents(parserText(d.text), names).slice(0, 100))
            components.push({ name: c.name, section: c.section, text: c.text, exact: c.exact, alsoIn: [], doc: docRef(d, c.line) });
        for (const c of parseMermaid(parserText(d.text))) {
            const hits = chainHits(c, names);
            if (hits.size)
                chains.push({ title: c.title, nodes: c.nodes.map(n => ({ ...n, hit: hits.has(n.id) })), edges: c.edges, layers: c.layers, doc: docRef(d, c.line) });
        }
        parserText(d.text).split(/\r?\n/).forEach((line, index) => {
            const m = line.match(/^\|\s*(D\d+)\s*\|\s*(.+)/);
            if (m && names.some(n => line.includes(n)))
                decisions.push({ id: m[1], text: m[2].replace(/\|/g, ' ').trim(), via: names.filter(n => line.includes(n)).join(', '), doc: docRef(d, index + 1) });
        });
    }
    return { tasks, stories, requirements, components: components.slice(0, 200), chains: chains.slice(0, 50).map(c => { const nodes = c.nodes.slice(0, 200); const allowed = new Set(nodes.map(n => n.id)); return { ...c, nodes, edges: c.edges.filter(e => allowed.has(e.from) && allowed.has(e.to)).slice(0, 400), layers: c.layers.slice(0, 50).map(l => ({ ...l, nodes: l.nodes.filter(n => allowed.has(n)) })) }; }), decisions: decisions.slice(0, 200) };
}
export async function relations(files: Map<string, string>, p: string, names: string[], check: () => void): Promise<C.ContextRelations> {
    const incoming: C.ContextCodeReference[] = [], outgoing: C.ContextCodeReference[] = [];
    const seen = new Set<string>();
    const own = mask(files.get(p) ?? '');
    const identifiers = new Set(own.match(/\b[A-Za-z_]\w*\b/g) ?? []);
    for (const [other, text] of files) {
        check();
        await new Promise<void>(resolve => setImmediate(resolve));
        check();
        if (other === p)
            continue;
        const clean = mask(text);
        const wanted = new Set(names);
        let line = 1;
        for (const match of clean.matchAll(/\b[A-Za-z_]\w*\b|\n/g)) {
            if (match[0] === '\n') {
                line++;
                continue;
            }
            const key = JSON.stringify([other, match[0], line]);
            if (wanted.has(match[0]) && incoming.length < 1000 && !seen.has(key)) {
                seen.add(key);
                incoming.push({ name: match[0], path: other, line, kind: 'text-reference', test: isTest(other), note: 'Identifier match, not a proven call.' });
            }
        }
        for (const d of describe(other, text))
            if (identifiers.has(d.name) && outgoing.length < 1000) {
                const offset = clean.indexOf(d.name);
                outgoing.push({ name: d.name, path: other, line: clean.slice(0, offset).split('\n').length, kind: 'text-reference', test: isTest(other), note: 'Declaration name appears in selected source; resolution is unproven.' });
            }
    }
    return { status: 'partial', method: 'text-reference', indexedAt: Date.now(), incoming, incoming2: [], outgoing, limitations: ['Bounded local identifier matches, not semantic calls; lists are capped at 1000 entries per direction.', 'Comments and ordinary strings are masked; language syntax, namespaces, interpolation and overload resolution are incomplete.', 'Zero observed references does not establish absence of callers or tests.'] };
}
