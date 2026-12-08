// Spec Kit: tasks.md (taken met bestanden en user story) en spec.md (user stories, FR's).
export interface ParsedTask {
    id: string;
    done: boolean;
    story: string | null;
    text: string;
    files: string[];
    mentions: string[];
    line: number;
    /** Index into ParsedTasks.phases, or -1 before the first phase heading. */
    phase: number;
}
export interface ParsedPhase {
    number: number;
    title: string;
    story: string | null;
    goal: string;
    line: number;
}
// Shared adapter work/output budgets, also used by association joins.
export const ADAPTER_LIMITS = { tasks: 500, stories: 100, requirements: 200, coverageRows: 500, rangeIds: 500 } as const;
export interface ParsedTasks {
    limited: boolean;
    tasks: ParsedTask[];
    phases: ParsedPhase[];
    coverage: {
        requirements: string[];
        tasks: string[];
    }[];
    phaseStories: Map<string, string>;
}
export interface ParsedStory {
    id: string;
    number: string;
    title: string;
    priority: string | null;
    summary: string;
    line: number;
}
export interface ParsedRequirement {
    id: string;
    text: string;
    line: number;
}
const FILE_TOKEN = /\.(cs|ts|tsx|js|html|scss|css|json|csproj|sln|sql|ya?ml|md|razor|cshtml|props|targets)$/i;
function expandRange(raw: string, prefix: string, limit: () => void): string[] {
    // "T024–T034" of "FR-009–FR-023" (ook met - of ..)
    const out = new Set<string>();
    const pattern = prefix === "T" ? /T(\d+)(?:\s*[–—-]\s*T(\d+))?/g : /FR-(\d+)([a-z]?)(?:\s*[–—-]\s*FR-(\d+))?/g;
    const add = (id: string) => {
        if (out.size < ADAPTER_LIMITS.rangeIds) out.add(id);
        else if (!out.has(id)) limit();
    };
    for (const match of raw.matchAll(pattern)) {
        if (prefix === "T") {
            const start = Number(match[1]);
            const end = match[2] ? Number(match[2]) : start;
            if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end > 1000000 || end < start)
                continue;
            if (end - start >= ADAPTER_LIMITS.rangeIds) limit();
            const width = match[1].length;
            for (let n = start; n <= end && n - start < ADAPTER_LIMITS.rangeIds; n++)
                add(`T${String(n).padStart(width, "0")}`);
        }
        else {
            const start = Number(match[1]);
            const end = match[3] ? Number(match[3]) : start;
            if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end > 1000000 || end < start)
                continue;
            if (end - start >= ADAPTER_LIMITS.rangeIds) limit();
            const width = match[1].length;
            if (match[2] && !match[3])
                add(`FR-${match[1]}${match[2]}`);
            else
                for (let n = start; n <= end && n - start < ADAPTER_LIMITS.rangeIds; n++)
                    add(`FR-${String(n).padStart(width, "0")}`);
        }
    }
    return [...out];
}
function abbreviations(text: string): [
    string,
    string
][] {
    const found = new Map<string, string>();
    for (const line of text.split(/\r?\n/).slice(0, 60)) {
        if (!/abbreviation|afkorting/i.test(line))
            continue;
        for (const match of line.matchAll(/`([A-Za-z][\w.]*)`\s*=\s*`([^`]+)`/g))
            found.set(match[1], match[2]);
    }
    // Langste eerst, en afkortingen die zelf afkortingen gebruiken uitklappen.
    const entries = [...found.entries()].sort((a, b) => b[0].length - a[0].length);
    for (let pass = 0; pass < 4; pass++) {
        for (const entry of entries)
            entry[1] = expandPath(entry[1], entries.filter((other) => other !== entry)).slice(0, 4096);
    }
    return entries;
}
function expandPath(token: string, abbrevs: [
    string,
    string
][]): string {
    for (const [short, long] of abbrevs) {
        if (token === short)
            return long;
        if (token.startsWith(`${short}/`))
            return long + token.slice(short.length);
    }
    return token;
}
export function parseTasks(text: string): ParsedTasks {
    let limited = false;
    const limit = () => { limited = true; };
    const abbrevs = abbreviations(text);
    const lines = text.split(/\r?\n/);
    const tasks: ParsedTask[] = [];
    const phaseStories = new Map<string, string>();
    const phases: ParsedPhase[] = [];
    let phaseStory: string | null = null;
    let current = -1;
    lines.forEach((line, index) => {
        const anyPhase = line.match(/^##\s+Phase\s+(\d+)[^:]*:\s*(.+)$/i);
        const phase = line.match(/^##\s+Phase\s+\d+[^:]*:\s*User Story\s+(\d+)\s*[—–-]\s*(.+)$/i);
        if (anyPhase) {
            const title = anyPhase[2].replace(/\s*\((?:P\d|shared|blocks|D\d)[^)]*\)/gi, "").replace(/[🎯].*$/u, "").trim();
            phases.push({ number: Number(anyPhase[1]), title, story: phase ? `US${phase[1]}` : null, goal: "", line: index + 1 });
            current = phases.length - 1;
        }
        else if (/^##\s/.test(line)) {
            current = -1;
        }
        const goal = current >= 0 && !phases[current].goal ? line.match(/^\*\*(?:Goal|Purpose|Doel)\*\*:?\s*(.+)$/i) : null;
        if (goal)
            phases[current].goal = goal[1].replace(/\*\*(?:Independent test|Onafhankelijke test)\*\*:?.*$/i, "").trim();
        if (phase) {
            phaseStory = `US${phase[1]}`;
            phaseStories.set(phaseStory, phase[2].replace(/\s*\(P\d\).*$/, "").replace(/[🎯].*$/u, "").trim());
            return;
        }
        if (/^##\s/.test(line))
            phaseStory = null;
        const match = line.match(/^\s*[-*]\s+\[( |x|X)\]\s+(T\d+[a-z]?)\b\s*(.*)$/);
        if (!match)
            return;
        if (tasks.length >= ADAPTER_LIMITS.tasks) { limit(); return; }
        const rest = match[3];
        const story = rest.match(/\[(US\d+)\]/)?.[1] ?? phaseStory;
        const split = rest.search(/\s[—–-]\s*files?:/i);
        const description = (split >= 0 ? rest.slice(0, split) : rest).replace(/\[(P|US\d+)\]\s*/g, "").trim();
        const filePart = split >= 0 ? rest.slice(split) : rest;
        const files = [...filePart.matchAll(/`([^`]+)`/g)]
            .map((m) => m[1].trim())
            .filter((token) => token.includes("/") || FILE_TOKEN.test(token))
            .map((token) => expandPath(token.replace(/\\/g, "/"), abbrevs));
        const mentions = [...rest.matchAll(/`([A-Za-z_][\w.]*)`/g)].map((m) => m[1].split(".").pop() ?? m[1]);
        tasks.push({ id: match[2], done: match[1].toLowerCase() === "x", story, text: description, files, mentions, line: index + 1, phase: current });
    });
    const coverage: ParsedTasks["coverage"] = [];
    const seenRows = new Set<string>();
    const start = lines.findIndex((line) => /^##\s+Requirement coverage/i.test(line));
    if (start >= 0) {
        for (const line of lines.slice(start + 1)) {
            if (/^##\s/.test(line))
                break;
            const cells = line.split("|").map((cell) => cell.trim());
            if (cells.length < 4 || /^-+$/.test(cells[1]) || /requirement/i.test(cells[1]))
                continue;
            const rowKey = JSON.stringify([cells[1], cells[2]]);
            if (seenRows.has(rowKey))
                continue;
            if (coverage.length >= ADAPTER_LIMITS.coverageRows) { limit(); break; }
            seenRows.add(rowKey);
            const requirements = expandRange(cells[1], "FR", limit);
            const taskIds = expandRange(cells[2], "T", limit);
            if (requirements.length && taskIds.length)
                coverage.push({ requirements, tasks: taskIds });
        }
    }
    return { tasks, phases, coverage, phaseStories, limited };
}
export function parseSpec(text: string): {
    stories: ParsedStory[];
    requirements: ParsedRequirement[];
    limited: boolean;
} {
    const lines = text.split(/\r?\n/);
    let limited = false;
    const stories: ParsedStory[] = [];
    const requirements: ParsedRequirement[] = [];
    lines.forEach((line, index) => {
        const story = line.match(/^###\s+User Story\s+(\d+)\s*[-–—]\s*(.+?)\s*(?:\(Priority:\s*(P\d)\))?\s*$/i);
        if (story && stories.length >= ADAPTER_LIMITS.stories) limited = true;
        if (story && stories.length < ADAPTER_LIMITS.stories) {
            const body: string[] = [];
            for (const next of lines.slice(index + 1)) {
                if (/^#{2,3}\s/.test(next) || /^\*\*(Why|Independent Test|Acceptance)/i.test(next))
                    break;
                body.push(next);
            }
            stories.push({ id: `US${story[1]}`, number: story[1], title: story[2], priority: story[3] ?? null, summary: body.join("\n").trim(), line: index + 1 });
        }
        const requirement = line.match(/^\s*[-*]\s+\*\*(FR-\d+[a-z]?)\*\*:?\s*(.*)$/);
        if (requirement && requirements.length >= ADAPTER_LIMITS.requirements) limited = true;
        if (requirement && requirements.length < ADAPTER_LIMITS.requirements)
            requirements.push({ id: requirement[1], text: requirement[2].replace(/^:\s*/, ""), line: index + 1 });
    });
    return { stories, requirements, limited };
}
function globMatch(pattern: string, target: string): boolean {
    // Greedy wildcard matching avoids attacker-controlled regex backtracking.
    const match = (value: string) => {
        let p = 0, v = 0, star = -1, retry = 0;
        while (v < value.length) {
            if (pattern[p] === value[v]) {
                p++;
                v++;
            }
            else if (pattern[p] === '*') {
                star = p++;
                retry = v;
            }
            else if (star >= 0 && value[retry] !== '/') {
                p = star + 1;
                v = ++retry;
            }
            else
                return false;
        }
        while (pattern[p] === '*')
            p++;
        return p === pattern.length;
    };
    if (match(target))
        return true;
    for (let i = 0; i < target.length; i++)
        if (target[i] === '/' && match(target.slice(i + 1)))
            return true;
    return false;
}
/** Hoe sterk noemt een taak dit bestand? */
export function matchTaskFile(task: ParsedTask, path: string, typeNames: string[]): "path" | "file name" | "class name" | null {
    const normalized = path.replace(/\\/g, "/");
    const lower = normalized.toLowerCase();
    const base = lower.split("/").pop() ?? lower;
    let best: "path" | "file name" | null = null;
    for (const file of task.files) {
        const token = file.toLowerCase();
        if (token.includes("*")) {
            if (globMatch(token, lower))
                return "path";
            continue;
        }
        if (token.includes("/")) {
            if (lower === token || lower.endsWith(`/${token}`))
                return "path";
            continue;
        }
        if (token === base)
            best = "file name";
    }
    if (best)
        return best;
    if (typeNames.some((name) => task.mentions.includes(name)))
        return "class name";
    return null;
}
