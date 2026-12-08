import path from 'node:path';
import type { RepositorySnapshot } from '../../shared/contracts';
import type * as C from '../../shared/context-workspace';
import { relativePath } from './io';
import { describe, isTest, layer, signals } from './analysis';
import { associations, docRef, featureDto, type Loaded, type FeatureData, parserText } from './sources';
import { parseTasks } from './spec';
const ranks = ['Contract', 'API / UI', 'Use case', 'Validation', 'Service', 'Domain / model', 'Provider / adapter', 'Persistence', 'Migration', 'Wiring / config', 'Other', 'Test'];
export async function buildBriefing(data: Loaded, selected: FeatureData | null, snapshot: RepositorySnapshot, check: () => void): Promise<C.ContextBriefing> {
    const files = [...new Map(snapshot.files.filter(f => relativePath(f.path)).map(f => [f.path, f])).values()];
    const paths = files.map(f => f.path);
    const groups = new Map<string, C.ContextReviewGroup>();
    const chains = new Map<string, C.ContextChain>(), decisions = new Map<string, C.ContextDecision>();
    let mapped = 0;
    const phases = selected?.docs.filter(d => path.posix.basename(d.rel) === 'tasks.md').map(d => ({ d, parsed: parseTasks(parserText(d.text)) })) ?? [];
    for (const f of files) {
        check();
        const names = describe(f.path, data.sourceFiles.get(f.path) ?? '').map(d => d.name);
        const linked = await associations(selected, f.path, names, paths, check);
        if (linked.tasks.length)
            mapped++;
        const matchingPhases = phases.flatMap(({ d, parsed }) => parsed.phases.flatMap((phase, index) => parsed.tasks.some(t => t.phase === index && linked.tasks.some(l => l.id === t.id && l.doc.id === d.id)) ? [{ phase, key: `phase:${d.id}:${index}` }] : []));
        const story = linked.stories[0] ?? null;
        const phase = matchingPhases[0];
        const fileLayer = layer(f.path);
        const key = phase?.key ?? (story ? `story:${story.id}` : `layer:${fileLayer}`);
        if (!groups.has(key))
            groups.set(key, { key, kind: phase ? 'phase' : story ? 'story' : 'layer', title: phase ? `Phase ${phase.phase.number}: ${phase.phase.title}` : story ? `${story.id}: ${story.title}` : fileLayer, goal: phase?.phase.goal ?? story?.summary ?? 'Review actual comparison changes; no linked feature evidence.', story, steps: [] });
        groups.get(key)!.steps.push({ path: f.path, name: path.posix.basename(f.path), layer: fileLayer, chainStep: linked.chains[0]?.edges.find(e => linked.chains[0].nodes.some(n => n.hit && n.id === e.to))?.step ?? null, tasks: linked.tasks.map(t => t.id), alsoIn: matchingPhases.slice(1).map(p => p.phase.title), test: isTest(f.path) });
        for (const c of linked.chains)
            chains.set(`${c.doc.id}:${c.doc.line}`, c);
        for (const d of linked.decisions)
            decisions.set(`${d.doc.id}:${d.id}`, d);
        await new Promise<void>(resolve => setImmediate(resolve));
    }
    const bounded: C.ContextReviewGroup[] = [];
    for (const g of groups.values()) {
        g.steps.sort((a, b) => ranks.indexOf(a.layer) - ranks.indexOf(b.layer) || a.name.replace(/^I(?=[A-Z])/, '').localeCompare(b.name.replace(/^I(?=[A-Z])/, '')) || (/^I[A-Z]/.test(a.name) ? -1 : 1));
        for (let i = 0; i < g.steps.length; i += 20)
            bounded.push({ ...g, key: `${g.key}:${i / 20}`, title: g.steps.length > 20 ? `${g.title} · Part ${i / 20 + 1}` : g.title, steps: g.steps.slice(i, i + 20) });
    }
    const summary = selected?.docs.find(d => /(^|\/)(fo|spec)\.md$/.test(d.rel)) ?? (selected?.docs ?? data.docs)[0];
    return { feature: featureDto(selected), summary: summary ? { text: summary.text.slice(0, 1600), source: docRef(summary) } : null, groups: bounded, chains: [...chains.values()], decisions: [...decisions.values()], totals: { changed: files.length, mapped, unmapped: files.length - mapped, tests: files.filter(f => isTest(f.path)).length }, signals: { coverage: 'partial', files: files.map(signals) }, documents: (selected?.docs ?? data.docs).map(d => docRef(d)) };
}
