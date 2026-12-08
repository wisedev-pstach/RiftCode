// Architectuur en TD: componentbeschrijvingen en mermaid call chains.
export interface FoundComponent {
    name: string;
    section: string;
    text: string;
    exact: boolean;
    line: number;
}
export interface ParsedChain {
    title: string;
    line: number;
    nodes: {
        id: string;
        label: string;
    }[];
    edges: {
        step: string | null;
        label: string;
        from: string;
        to: string;
        dashed: boolean;
    }[];
    /** Subgraphs (lagen) in volgorde, met de nodes erin. */
    layers: {
        title: string;
        nodes: string[];
    }[];
}
/** Namen waaronder een type in ontwerpdocumenten kan staan. */
export function nameVariants(typeName: string): string[] {
    const variants = new Set([typeName]);
    if (/^I[A-Z]/.test(typeName))
        variants.add(typeName.slice(1));
    for (const suffix of ["UseCase", "UseCaseTests", "Tests", "Test"]) {
        if (typeName.endsWith(suffix) && typeName.length > suffix.length + 2)
            variants.add(typeName.slice(0, -suffix.length));
    }
    return [...variants];
}
function headingAt(lines: string[], index: number): string {
    for (let i = index; i >= 0; i--) {
        const match = lines[i].match(/^#{1,6}\s+(.+)$/);
        if (match)
            return match[1].trim();
    }
    return "";
}
function indent(line: string): number {
    return line.match(/^\s*/)?.[0].length ?? 0;
}
const escape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function findComponents(text: string, typeNames: string[]): FoundComponent[] {
    const lines = text.split(/\r?\n/);
    const results: FoundComponent[] = [];
    const seen = new Set<number>();
    let inFence = false;
    const fences = lines.map((line) => {
        if (/^\s*```/.test(line)) {
            inFence = !inFence;
            return true;
        }
        return inFence;
    });
    for (const typeName of typeNames) {
        for (const name of nameVariants(typeName)) {
            const exactBullet = new RegExp(`^\\s*(?:[-*]|\\d+\\.)\\s+(?:\\*\\*)?\`${escape(name)}\`(?:\\*\\*)?(?![\\w])`);
            const tableRow = new RegExp(`^\\|\\s*(?:\\*\\*)?\`?${escape(name)}\`?(?:\\*\\*)?\\s*\\|`);
            lines.forEach((line, index) => {
                if (seen.has(index) || fences[index])
                    return;
                if (!exactBullet.test(line) && !tableRow.test(line))
                    return;
                seen.add(index);
                const block = [line];
                if (!line.startsWith("|")) {
                    const base = indent(line);
                    for (const next of lines.slice(index + 1)) {
                        if (!next.trim()) {
                            block.push(next);
                            continue;
                        }
                        if (indent(next) <= base && /^\s*([-*]|\d+\.|#|\|)/.test(next))
                            break;
                        if (indent(next) <= base && !/^\s/.test(next) && block.at(-1)?.trim() === "")
                            break;
                        block.push(next);
                    }
                }
                results.push({ name, section: headingAt(lines, index), text: block.join("\n").trim(), exact: true, line: index + 1 });
            });
        }
    }
    if (results.length)
        return results;
    // Geen eigen beschrijving: toon waar het type genoemd wordt (max 3).
    for (const typeName of typeNames) {
        for (const name of nameVariants(typeName)) {
            const mention = new RegExp(`\`${escape(name)}\``);
            lines.forEach((line, index) => {
                if (results.length >= 3 || seen.has(index) || fences[index] || !mention.test(line))
                    return;
                seen.add(index);
                results.push({ name, section: headingAt(lines, index), text: line.trim(), exact: false, line: index + 1 });
            });
        }
    }
    return results;
}
const NODE = /([A-Za-z_][\w-]*)\s*(\[\(|\(\[|\[\[|\(\(|\[\/|\[\\|\[|\(|\{\{|\{|>)/y;
const CLOSERS: Record<string, string> = { "[(": ")]", "([": "])", "[[": "]]", "((": "))", "[/": "/]", "[\\": "\\]", "[": "]", "(": ")", "{{": "}}", "{": "}", ">": "]" };
function cleanLabel(raw: string): string {
    return raw
        .replace(/^"|"$/g, "")
        .replace(/<br\s*\/?>/gi, " · ")
        .replace(/<[^>]+>/g, "")
        .replace(/#quot;/g, '"')
        .replace(/\s+/g, " ")
        .replace(/(?:\s*·\s*){2,}/g, " · ")
        .replace(/^\s*·\s*|\s*·\s*$/g, "")
        .trim();
}
/** Vervangt node-definities (`id[Label]`) door alleen het id en onthoudt de labels. */
function stripNodes(statement: string, labels: Map<string, string>): string {
    let out = "";
    let i = 0;
    while (i < statement.length) {
        const quote = statement[i] === '"' ? statement.indexOf('"', i + 1) : -1;
        if (quote > i) {
            out += statement.slice(i, quote + 1);
            i = quote + 1;
            continue;
        }
        if (statement[i] === "|") {
            const end = statement.indexOf("|", i + 1);
            if (end > i) {
                out += statement.slice(i, end + 1);
                i = end + 1;
                continue;
            }
        }
        NODE.lastIndex = i;
        const match = (i === 0 || /[\s;&>|-]/.test(statement[i - 1])) ? NODE.exec(statement) : null;
        if (match && !(match[2] === ">" && /-$/.test(statement.slice(0, i).trimEnd()))) {
            const closer = CLOSERS[match[2]];
            const begin = i + match[0].length;
            let end = -1;
            if (statement[begin] === '"') {
                const q = statement.indexOf('"', begin + 1);
                end = q > 0 ? statement.indexOf(closer, q) : -1;
            }
            else {
                end = statement.indexOf(closer, begin);
            }
            if (end > 0) {
                labels.set(match[1], cleanLabel(statement.slice(begin, end)));
                out += match[1];
                i = end + closer.length;
                continue;
            }
        }
        out += statement[i];
        i++;
    }
    return out;
}
const EDGE = /^\s*([A-Za-z_][\w-]*)\s*(?:--\s*"([^"]*)"\s*-->|--\s*([^">|-][^>|]*?)\s*-->|-\.\s*"([^"]*)"\s*\.->|-\.\s*([^".][^.]*?)\s*\.->|==\s*"([^"]*)"\s*==>|-->\s*\|([^|]*)\||-\.->\s*\|([^|]*)\||==>\s*\|([^|]*)\||(-->|-\.->|==>|---|-\.-))\s*/;
export function parseMermaid(text: string): ParsedChain[] {
    const lines = text.split(/\r?\n/);
    const chains: ParsedChain[] = [];
    for (let i = 0; i < lines.length; i++) {
        if (!/^\s*```mermaid\s*$/.test(lines[i]))
            continue;
        const start = i;
        const body: string[] = [];
        for (i = i + 1; i < lines.length && !/^\s*```\s*$/.test(lines[i]); i++)
            body.push(lines[i]);
        if (!/^\s*(flowchart|graph)\b/.test(body[0] ?? ""))
            continue;
        const labels = new Map<string, string>();
        const order: string[] = [];
        const edges: ParsedChain["edges"] = [];
        const layers: ParsedChain["layers"] = [];
        const stack: ParsedChain["layers"] = [];
        const note = (id: string): void => {
            if (!order.includes(id))
                order.push(id);
            const layer = stack.at(-1);
            if (layer && !layer.nodes.includes(id))
                layer.nodes.push(id);
        };
        for (const raw of body.slice(1)) {
            for (const piece of raw.split(";")) {
                const trimmed = piece.trim();
                const sub = trimmed.match(/^subgraph\s+([\w-]+)\s*(?:\[\s*"?([^\]"]+)"?\s*\])?/);
                if (sub) {
                    const layer = { title: cleanLabel(sub[2] ?? sub[1]), nodes: [] as string[] };
                    layers.push(layer);
                    stack.push(layer);
                    continue;
                }
                if (/^end\b/.test(trimmed)) {
                    stack.pop();
                    continue;
                }
                if (!trimmed || /^(%%|classDef|class\s|style\s|linkStyle|click\s|direction\s)/.test(trimmed) || trimmed.includes("~~~"))
                    continue;
                let rest = stripNodes(trimmed, labels);
                let guard = 0;
                while (guard++ < 20) {
                    const match = rest.match(EDGE);
                    if (!match) {
                        const single = rest.match(/^\s*([A-Za-z_][\w-]*)\s*$/);
                        if (single)
                            note(single[1]);
                        break;
                    }
                    const from = match[1];
                    const label = cleanLabel(match[2] ?? match[3] ?? match[4] ?? match[5] ?? match[6] ?? match[7] ?? match[8] ?? match[9] ?? "");
                    const after = rest.slice(match[0].length);
                    const target = after.match(/^([A-Za-z_][\w-]*)/);
                    if (!target)
                        break;
                    const to = target[1];
                    note(from);
                    note(to);
                    rest = after;
                    // Open links (---, -.-) zijn layout of lagen, geen aanroep.
                    if (match[10] === "---" || match[10] === "-.-")
                        continue;
                    const stepMatch = label.match(/^(\d+[a-z]?)\s+(.*)$/);
                    edges.push({
                        step: stepMatch?.[1] ?? null,
                        label: stepMatch ? stepMatch[2] : label,
                        from,
                        to,
                        dashed: /-\./.test(match[0])
                    });
                }
            }
        }
        if (!edges.length && !layers.some((layer) => layer.nodes.length))
            continue;
        // Titel: dichtstbijzijnde kop, plus de regel vlak erboven als die tekst is.
        const heading = headingAt(lines, start);
        let caption = "";
        for (let j = start - 1; j >= 0 && j > start - 4; j--) {
            const t = lines[j].trim();
            if (!t)
                continue;
            if (/^(#|```|\|)/.test(t))
                break;
            const clean = t.replace(/[*_`]/g, "");
            if (clean.length <= 70 || clean.endsWith(":"))
                caption = clean.replace(/:$/, "").slice(0, 120);
            break;
        }
        chains.push({
            title: caption && caption !== heading ? `${heading} · ${caption}` : heading,
            line: start + 1,
            nodes: order.map((id) => ({ id, label: labels.get(id) ?? id })),
            edges,
            layers: layers.filter((layer) => layer.nodes.length)
        });
    }
    // Several diagrams under one heading: tell them apart by their entry point.
    const counts = new Map<string, number>();
    for (const chain of chains)
        counts.set(chain.title, (counts.get(chain.title) ?? 0) + 1);
    for (const chain of chains) {
        if ((counts.get(chain.title) ?? 0) < 2)
            continue;
        const first = chain.edges[0];
        const node = first ? chain.nodes.find((item) => item.id === first.to) : chain.nodes[0];
        const entry = node?.label.split(" · ")[0].slice(0, 50);
        if (entry)
            chain.title = `${chain.title} · ${entry}`;
    }
    return chains;
}
export function chainHits(chain: ParsedChain, typeNames: string[]): Set<string> {
    const names = typeNames.flatMap(nameVariants).map((name) => name.toLowerCase());
    const hits = new Set<string>();
    for (const node of chain.nodes) {
        const label = node.label.toLowerCase();
        const words = label.split(/[^a-z0-9_]+/);
        if (names.some((name) => label === name || words.includes(name)))
            hits.add(node.id);
    }
    return hits;
}
