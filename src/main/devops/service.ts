import {createHash} from 'node:crypto';
import {mkdir, writeFile, chmod} from 'node:fs/promises';
import {join} from 'node:path';
import type {DevOpsApi, DevOpsComment, DevOpsPullRequest, DevOpsPushItem, DevOpsPushReceipt, DevOpsRepository, DevOpsResult, DevOpsStatus, DevOpsThread} from '../../shared/devops';
import {azInstallCommand, azToken, findAz, loginArgs, organizationTenant, parseDevOpsRemote, runProcess, type TokenResult} from './azure';

export type DevOpsDeps = {
  /** The open repository root, or null. */
  root: () => string | null;
  /** Runs git in the repository (no shell); rejects with a readable message on failure. */
  git: (root: string, args: string[], timeout?: number, env?: Record<string, string>) => Promise<string>;
  /** Directory for the private PR context files. */
  dataDir: string;
  network?: typeof fetch;
  az?: () => Promise<string | null>;
  token?: (az: string, tenant: string | null) => Promise<TokenResult>;
  run?: typeof runProcess;
};

const BRANCH = /^(?!-)(?!.*\.\.)[\w./@+-]{1,250}$/;
const stripRef = (ref: string) => ref.replace(/^refs\/heads\//, '');
const fail = <T>(message: string, status?: DevOpsStatus): DevOpsResult<T> => ({ok: false, message, ...(status ? {status} : {})});

/** Plain text from DevOps HTML fields (work item descriptions, acceptance criteria). */
export function htmlToText(html: string): string {
  return html.replace(/<(br|\/p|\/div|\/li|\/h\d)\s*\/?>/gi, '\n').replace(/<li[^>]*>/gi, '- ').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n').trim();
}

/** Comments and threads people wrote: no system messages, nothing deleted. */
export function normalizeThreads(raw: unknown, userId: string | null): DevOpsThread[] {
  const value = (raw as {value?: unknown[]})?.value ?? [];
  const threads: DevOpsThread[] = [];
  for (const t of value as Array<Record<string, any>>) {
    if (!t || t.isDeleted) continue;
    const comments: DevOpsComment[] = (Array.isArray(t.comments) ? t.comments : [])
      .filter((c: any) => c && !c.isDeleted && c.commentType !== 'system' && typeof c.content === 'string' && c.content.trim())
      .map((c: any) => ({id: Number(c.id), parentId: Number(c.parentCommentId) || 0, author: String(c.author?.displayName ?? 'Someone'), content: String(c.content), date: String(c.publishedDate ?? ''), mine: !!userId && c.author?.id === userId}));
    if (!comments.length) continue;
    const ctx = t.threadContext ?? null;
    const right = ctx?.rightFileStart, left = ctx?.leftFileStart;
    threads.push({
      id: Number(t.id), status: String(t.status ?? 'unknown'),
      filePath: typeof ctx?.filePath === 'string' ? ctx.filePath.replace(/^\/+/, '') : null,
      line: Number(right?.line ?? left?.line) || null,
      endLine: Number((right ? ctx?.rightFileEnd?.line : ctx?.leftFileEnd?.line)) || null,
      side: right || !left ? 'right' : 'left', comments
    });
  }
  return threads;
}

export function createDevOpsService(deps: DevOpsDeps): DevOpsApi {
  const network = deps.network ?? fetch;
  const az = deps.az ?? findAz;
  const run = deps.run ?? runProcess;
  const tenants = new Map<string, string | null>();
  const tokens = new Map<string, {token: string; expires: number}>();
  const users = new Map<string, string | null>();

  async function repository(): Promise<DevOpsRepository | DevOpsStatus> {
    const root = deps.root();
    if (!root) return {kind: 'no-repository'};
    let remotes = '';
    try {remotes = await deps.git(root, ['remote', '-v'], 10_000);} catch { /* no remotes */ }
    const lines = remotes.split('\n').map(line => line.split(/\s+/)).filter(parts => parts[2] === '(fetch)');
    const ordered = [...lines.filter(parts => parts[0] === 'origin'), ...lines.filter(parts => parts[0] !== 'origin')];
    for (const [name, url] of ordered) {const parsed = parseDevOpsRemote(url ?? '', name); if (parsed) return parsed;}
    return {kind: 'unsupported', message: 'This repository has no Azure DevOps remote.'};
  }

  async function tenant(org: string): Promise<string | null> {
    if (!tenants.has(org)) tenants.set(org, await organizationTenant(org, network));
    return tenants.get(org) ?? null;
  }

  /** A ready repository plus token, or the status explaining why not. */
  async function session(): Promise<{repo: DevOpsRepository; token: string} | DevOpsStatus> {
    const repo = await repository();
    if ('kind' in repo) return repo;
    const exe = await az();
    if (!exe) return {kind: 'no-az', message: `Azure CLI (az) was not found. Install it (${azInstallCommand()}), run az login once, then click Retry.`};
    const t = await tenant(repo.org);
    const cached = tokens.get(repo.org);
    if (cached && cached.expires - Date.now() > 5 * 60_000) return {repo, token: cached.token};
    const result = await (deps.token ?? ((exe2, ten) => azToken(exe2, ten, run)))(exe, t);
    if (!result.ok) {
      if (result.reason === 'signed-out') return {kind: 'signed-out', message: result.message, command: ['az', ...loginArgs(t)].join(' ')};
      return {kind: 'error', message: result.message};
    }
    tokens.set(repo.org, {token: result.token, expires: result.expires});
    return {repo, token: result.token};
  }

  async function call(s: {repo: DevOpsRepository; token: string}, path: string, init?: {method: string; body: unknown}, scope: 'repo' | 'org' = 'repo', version = '7.1'): Promise<any> {
    const e = encodeURIComponent, base = `https://dev.azure.com/${e(s.repo.org)}`;
    const url = scope === 'org' ? `${base}/_apis/${path}` : `${base}/${e(s.repo.project)}/_apis/git/repositories/${e(s.repo.repo)}/${path}`;
    const response = await network(url + (url.includes('?') ? '&' : '?') + 'api-version=' + version, {
      method: init?.method ?? 'GET', redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: {Authorization: `Bearer ${s.token}`, Accept: 'application/json', ...(init ? {'Content-Type': 'application/json'} : {})},
      ...(init ? {body: JSON.stringify(init.body)} : {})
    });
    if (response.status === 401 || response.status === 203) {tokens.delete(s.repo.org); throw new Error('Azure DevOps refused the sign-in. Sign in again.');}
    if (response.status === 403) throw new Error('Your account has no permission for this in Azure DevOps.');
    if (response.status === 404) throw new Error('Azure DevOps could not find this pull request or repository.');
    if (!response.ok) throw new Error(`Azure DevOps returned ${response.status}.`);
    return response.json();
  }

  async function user(s: {repo: DevOpsRepository; token: string}): Promise<string | null> {
    if (!users.has(s.repo.org)) {
      try {const data = await call(s, 'connectionData', undefined, 'org', '7.1-preview'); users.set(s.repo.org, typeof data?.authenticatedUser?.id === 'string' ? data.authenticatedUser.id : null);}
      catch {users.set(s.repo.org, null);}
    }
    return users.get(s.repo.org) ?? null;
  }

  async function withSession<T>(work: (s: {repo: DevOpsRepository; token: string}) => Promise<T>): Promise<DevOpsResult<T>> {
    const s = await session();
    if ('kind' in s) return fail(s.kind === 'ready' ? 'Not ready' : 'message' in s ? s.message : 'Open a repository first.', s);
    try {return {ok: true, value: await work(s)};}
    catch (error) {return fail(error instanceof Error ? error.message : String(error));}
  }

  function pullRequest(raw: any, repo: DevOpsRepository, userId: string | null = null): DevOpsPullRequest {
    return {
      id: Number(raw.pullRequestId), title: String(raw.title ?? ''), author: String(raw.createdBy?.displayName ?? ''), isDraft: !!raw.isDraft, mine: !!userId && raw.createdBy?.id === userId,
      source: stripRef(String(raw.sourceRefName ?? '')), target: stripRef(String(raw.targetRefName ?? '')), created: String(raw.creationDate ?? ''),
      url: `${repo.webUrl}/pullrequest/${Number(raw.pullRequestId)}`, description: String(raw.description ?? '')
    };
  }

  return {
    async status() {
      const s = await session();
      if ('kind' in s) return s;
      return {kind: 'ready', repository: s.repo, user: await user(s)};
    },

    async login() {
      const repo = await repository();
      if ('kind' in repo) return repo;
      const exe = await az();
      if (!exe) return {kind: 'no-az', message: `Azure CLI (az) was not found. Install it (${azInstallCommand()}), then click Retry.`};
      tokens.delete(repo.org);
      const result = await run(exe, loginArgs(await tenant(repo.org)), 5 * 60_000);
      if (result.code !== 0) return {kind: 'signed-out', message: 'Sign-in did not finish. Try again, or run the command below in a terminal.', command: ['az', ...loginArgs(await tenant(repo.org))].join(' ')};
      return this.status();
    },

    pullRequests: () => withSession(async s => {
      const [data, me] = await Promise.all([call(s, 'pullrequests?searchCriteria.status=active&$top=100'), user(s)]);
      return (data?.value ?? []).map((raw: any) => pullRequest(raw, s.repo, me)).sort((a: DevOpsPullRequest, b: DevOpsPullRequest) => b.id - a.id);
    }),

    checkout: ({id}) => withSession(async s => {
      const root = deps.root()!;
      const pr = pullRequest(await call(s, `pullrequests/${Number(id)}`), s.repo);
      if (!BRANCH.test(pr.source) || !BRANCH.test(pr.target)) throw new Error('This pull request uses branch names Rift does not check out.');
      const dirty = (await deps.git(root, ['status', '--porcelain=v1', '--untracked-files=no'], 15_000)).trim();
      if (dirty) throw new Error('You have uncommitted changes. Commit or stash them first; Rift did not touch them.');
      const remote = s.repo.remote;
      const fetchArgs = ['fetch', '--no-tags', remote, `+refs/heads/${pr.source}:refs/remotes/${remote}/${pr.source}`, `+refs/heads/${pr.target}:refs/remotes/${remote}/${pr.target}`];
      // Git prompts are off, so a remote without saved credentials cannot fetch. Reuse the az token for this
      // one command through env config (never argv, never written to git config); fall back to the user's own credentials.
      const bearer = {GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraHeader', GIT_CONFIG_VALUE_0: `Authorization: Bearer ${s.token}`};
      try {await deps.git(root, fetchArgs, 120_000, bearer);}
      catch {
        try {await deps.git(root, fetchArgs, 120_000);}
        catch {throw new Error(`Could not fetch ${pr.source} from ${remote}. Check that you can run git fetch in this repository; nothing was changed.`);}
      }
      const current = (await deps.git(root, ['branch', '--show-current'], 10_000)).trim();
      let exists = true;
      try {await deps.git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${pr.source}`], 10_000);} catch {exists = false;}
      let warning: string | null = null;
      if (!exists) await deps.git(root, ['checkout', '-b', pr.source, '--track', `${remote}/${pr.source}`], 60_000);
      else {
        if (current !== pr.source) await deps.git(root, ['checkout', pr.source], 60_000);
        try {await deps.git(root, ['merge', '--ff-only', `${remote}/${pr.source}`], 60_000);}
        catch {warning = `Your local ${pr.source} has commits that are not in the pull request, so it was left as is. The comparison includes them.`;}
      }
      return {branch: pr.source, targetRef: `${remote}/${pr.target}`, warning};
    }),

    threads: ({id}) => withSession(async s => normalizeThreads(await call(s, `pullrequests/${Number(id)}/threads`), await user(s))),

    contextFile: ({id}) => withSession(async s => {
      const pr = pullRequest(await call(s, `pullrequests/${Number(id)}`), s.repo);
      const refs = await call(s, `pullrequests/${Number(id)}/workitems`).catch(() => ({value: []}));
      const ids = (refs?.value ?? []).map((w: any) => Number(w.id)).filter((n: number) => n > 0).slice(0, 20);
      const items = ids.length ? (await call(s, `wit/workitems?ids=${ids.join(',')}&fields=System.Title,System.WorkItemType,System.State,System.Description,Microsoft.VSTS.Common.AcceptanceCriteria`, undefined, 'org').catch(() => ({value: []})))?.value ?? [] : [];
      const links = [...new Set((pr.description.match(/https?:\/\/[^\s)\]>"']+/g) ?? []).map(link => link.replace(/[.,;]+$/, '')))].slice(0, 20);
      const lines = [`# Pull request ${pr.id}: ${pr.title}`, '', `- Azure DevOps: ${pr.url}`, `- Author: ${pr.author}`, `- Branches: ${pr.source} → ${pr.target}${pr.isDraft ? ' (draft)' : ''}`, '', '## Description', '', pr.description.trim() || '_No description._'];
      for (const w of items) {
        const f = w.fields ?? {};
        lines.push('', `## ${f['System.WorkItemType'] ?? 'Work item'} ${w.id}: ${f['System.Title'] ?? ''}`, '', `State: ${f['System.State'] ?? 'unknown'}`);
        if (f['System.Description']) lines.push('', htmlToText(String(f['System.Description'])));
        if (f['Microsoft.VSTS.Common.AcceptanceCriteria']) lines.push('', '### Acceptance criteria', '', htmlToText(String(f['Microsoft.VSTS.Common.AcceptanceCriteria'])));
      }
      await mkdir(deps.dataDir, {recursive: true, mode: 0o700});
      const name = createHash('sha256').update(`${s.repo.org}/${s.repo.project}/${s.repo.repo}/${pr.id}`).digest('hex').slice(0, 16);
      const path = join(deps.dataDir, `pull-request-${pr.id}-${name}.md`);
      await writeFile(path, lines.join('\n') + '\n', {mode: 0o600});
      await chmod(path, 0o600);
      return {path, label: `Azure DevOps PR ${pr.id} · description${items.length ? ` and ${items.length} work item${items.length === 1 ? '' : 's'}` : ''}`, links};
    }),

    push: ({id, items}) => withSession(async s => {
      const receipts: DevOpsPushReceipt[] = [];
      const iterations = await call(s, `pullrequests/${Number(id)}/iterations`).catch(() => ({value: []}));
      const last = Math.max(1, ...((iterations?.value ?? []).map((it: any) => Number(it.id)).filter((n: number) => n > 0)));
      const threads = new Map<number, number>();
      try {for (const item of (items as DevOpsPushItem[]).slice(0, 50)) {
        const content = item.content.trim().slice(0, 150_000);
        if (!content) continue;
        if (item.kind === 'thread') {
          const line = item.line && item.line > 0 ? item.line : null;
          const body: Record<string, unknown> = {comments: [{parentCommentId: 0, content, commentType: 1}], status: 1};
          if (item.filePath) {
            const end = Math.max(line ?? 1, item.endLine ?? line ?? 1);
            body.threadContext = {filePath: '/' + item.filePath.replace(/^\/+/, ''), ...(line ? {rightFileStart: {line, offset: 1}, rightFileEnd: {line: end, offset: 1}} : {})};
            body.pullRequestThreadContext = {iterationContext: {firstComparingIteration: 1, secondComparingIteration: last}};
          }
          const created = await call(s, `pullrequests/${Number(id)}/threads`, {method: 'POST', body});
          receipts.push({key: item.key, threadId: Number(created.id), commentId: Number(created.comments?.[0]?.id ?? 1)});
        } else {
          if (!threads.has(item.threadId)) {
            const thread = await call(s, `pullrequests/${Number(id)}/threads/${Number(item.threadId)}`);
            threads.set(item.threadId, Number(thread?.comments?.[0]?.id ?? 1));
          }
          const created = await call(s, `pullrequests/${Number(id)}/threads/${Number(item.threadId)}/comments`, {method: 'POST', body: {parentCommentId: threads.get(item.threadId), content, commentType: 1}});
          receipts.push({key: item.key, threadId: item.threadId, commentId: Number(created.id)});
        }
      }} catch (error) {return {sent: receipts, error: error instanceof Error ? error.message : String(error)};}
      return {sent: receipts, error: null};
    })
  };
}
