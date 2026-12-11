import type { ContextDeclaration, ContextFileSignals } from '../../shared/context-workspace';
import type { ChangedFile } from '../../shared/contracts';
export const isTest = (p: string) => /(^|\/)(tests?|__tests__)(\/|$)|\.(test|spec)\.[^/]+$|Tests?\.cs$/i.test(p);
export function layer(p: string) {
    if (isTest(p))
        return 'Test';
    for (const [re, name] of [[/(^|\/)(interfaces?|contracts?)\/|\/I[A-Z]\w*\.cs$/, 'Contract'], [/(^|\/)(api|controllers?|pages?|views?)\/|\.component\.ts$/, 'API / UI'], [/(^|\/)(handlers?|commands?|queries?|usecases?)\//, 'Use case'], [/validator/i, 'Validation'], [/(^|\/)services?\/|Service\.(cs|ts)$/, 'Service'], [/(^|\/)(domain|models?|entities)\//, 'Domain / model'], [/(^|\/)(providers?|clients?|adapters?)\//, 'Provider / adapter'], [/persistence|repositor(y|ies)|DbContext|infrastructure/i, 'Persistence'], [/migrations?|\.sql$/i, 'Migration'], [/Program\.cs$|Startup\.cs$|config/i, 'Wiring / config']] as const)
        if (re.test(p))
            return name;
    return 'Other';
}
/** Linear lexical heuristic: mask ordinary literals/comments, including unfinished
 * ones. Never retry a failed closing-delimiter search at each nested opener.
 * Index by UTF-16 code units so offsets/columns and line endings stay intact. */
export function mask(text: string): string {
    const chunks: string[] = [];
    let plain = 0, i = 0;
    while (i < text.length) {
        const start = i;
        const c = text[i], next = text[i + 1];
        if (c === '/' && next === '/') {
            i += 2;
            while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i++;
        }
        else if (c === '/' && next === '*') {
            i += 2;
            while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
            i = Math.min(text.length, i + 2);
        }
        else if (c === '"' || c === "'" || c === '`' || (c === '@' && next === '"')) {
            const verbatim = c === '@';
            const quote = verbatim ? '"' : c;
            i += verbatim ? 2 : 1;
            while (i < text.length) {
                if (!verbatim && text[i] === '\\') {
                    i = Math.min(text.length, i + 2);
                }
                else if (text[i] === quote) {
                    if (verbatim && text[i + 1] === '"') i += 2;
                    else { i++; break; }
                }
                else i++;
            }
        }
        else { i++; continue; }
        chunks.push(text.slice(plain, start), text.slice(start, i).replace(/[^\r\n]+/g, part => ' '.repeat(part.length)));
        plain = i;
    }
    chunks.push(text.slice(plain));
    return chunks.join('');
}
export function describe(p: string, text: string): ContextDeclaration[] {
    const clean = mask(text);
    const out: ContextDeclaration[] = [];
    const pattern = /\.cs$/i.test(p) ? /\b(class|interface|record|struct|enum)\s+([A-Za-z_]\w*)([^\n{;]*)/g : /\bexport\s+(?:default\s+)?(?:abstract\s+|async\s+)?(class|interface|enum|type|function|const|let|var)\s+([A-Za-z_]\w*)([^\n{=;]*)/g;
    for (const m of clean.matchAll(pattern)) {
        if (out.length >= 100)
            break;
        const kind = ['const', 'let', 'var'].includes(m[1]) ? 'value' : m[1] as ContextDeclaration['kind'];
        const preceding = text.slice(Math.max(0, m.index! - 2000), m.index).match(/(?:\/\*\*([\s\S]*?)\*\/\s*|((?:\s*\/\/\/[^\n]*\n)+)\s*)(?:(?:public|internal|sealed|static|partial)\s+)*$/);
        const summary = preceding ? (preceding[1] ?? preceding[2] ?? '').replace(/\/\/\/|<[^>]+>|^\s*\*\s?/gm, '').replace(/\s+/g, ' ').trim() : null;
        const bases = (m[3].split(/\bextends\b|\bimplements\b|:/).slice(1).join(',').match(/[A-Za-z_]\w*(?:<[^>]*>)?/g) ?? []).slice(0, 8);
        const start = m.index! + m[0].length;
        const next = clean.slice(start).search(/\b(?:class|interface|record|struct|enum)\s+/);
        const body = clean.slice(start, next < 0 ? undefined : start + next);
        const members = [...body.matchAll(/(?:public|internal|protected)\s+(?:(?:static|async|virtual|override)\s+)*[\w<>?,\[\]]+\s+(\w+)\s*\(/g)].map(x => x[1]).slice(0, 8);
        const properties = [...body.matchAll(/\b\w+\s*\{\s*(?:get|set|init)\b/g)].length;
        out.push({ name: m[2], kind, summary: summary || null, bases, members, properties });
    }
    return out;
}
export function signals(file: ChangedFile): ContextFileSignals {
    const changeLines = file.additions + file.deletions;
    const score = changeLines >= 500 ? 5 : changeLines >= 100 ? 3 : changeLines >= 30 ? 1 : 0;
    return { path: file.path, score, level: score >= 5 ? 'high' : score >= 3 ? 'medium' : 'low', reasons: score ? [`${changeLines} changed lines; prioritize the larger change.`] : ['Review priority is based on authoritative comparison size.'], changeLines, references: null, tests: null, dataAccess: null, limitations: ['Static references are partial; absence of tests or callers is not established.'] };
}
