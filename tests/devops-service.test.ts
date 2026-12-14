import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseDevOpsRemote, loginArgs, windowsCommand, azInstallCommand} from '../src/main/devops/azure';
import {createDevOpsService, normalizeThreads, htmlToText, type DevOpsDeps} from '../src/main/devops/service';

test('Azure DevOps remotes parse from https, visualstudio.com and ssh; credentials are dropped', () => {
  const https = parseDevOpsRemote('https://Org@dev.azure.com/Org/My%20Project/_git/My%20Repo');
  assert.deepEqual(https && {org: https.org, project: https.project, repo: https.repo}, {org: 'Org', project: 'My Project', repo: 'My Repo'});
  assert.ok(!https!.webUrl.includes('@'));
  assert.equal(parseDevOpsRemote('https://org.visualstudio.com/Proj/_git/repo')?.repo, 'repo');
  assert.equal(parseDevOpsRemote('git@ssh.dev.azure.com:v3/Org/Proj/repo')?.project, 'Proj');
  assert.equal(parseDevOpsRemote('git@github.com:org/repo.git'), null);
  assert.deepEqual(loginArgs('t-1').slice(0, 3), ['login', '--tenant', 't-1']);
});

test('threads keep people\'s comments only, with file, line and ownership', () => {
  const threads = normalizeThreads({value: [
    {id: 1, status: 'active', threadContext: {filePath: '/src/a.ts', rightFileStart: {line: 4}, rightFileEnd: {line: 6}}, comments: [{id: 1, parentCommentId: 0, content: 'why?', author: {displayName: 'Ann', id: 'u1'}}, {id: 2, parentCommentId: 1, content: 'because', author: {displayName: 'Me', id: 'me'}}]},
    {id: 2, comments: [{id: 1, commentType: 'system', content: 'Policy status has been updated', author: {displayName: 'System'}}]},
    {id: 3, isDeleted: true, comments: [{id: 1, content: 'gone', author: {}}]},
    {id: 4, status: 'fixed', comments: [{id: 1, content: 'general remark', author: {displayName: 'Bob', id: 'u2'}}, {id: 2, isDeleted: true, content: 'x', author: {}}]}
  ]}, 'me');
  assert.deepEqual(threads.map(t => t.id), [1, 4]);
  assert.deepEqual([threads[0].filePath, threads[0].line, threads[0].endLine], ['src/a.ts', 4, 6]);
  assert.deepEqual(threads[0].comments.map(c => c.mine), [false, true]);
  assert.equal(threads[1].filePath, null);
  assert.equal(threads[1].comments.length, 1);
  assert.equal(htmlToText('<div>A&nbsp;&amp; B</div><ul><li>one</li></ul>'), 'A & B\n- one');
});

function fakeNetwork(log: Array<{url: string; method: string; body: any}>, failAt?: string): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input), method = init?.method ?? 'GET', body = init?.body ? JSON.parse(String(init.body)) : undefined;
    log.push({url, method, body});
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {status, headers: {'content-type': 'application/json'}});
    if (failAt && url.includes(failAt) && method === 'POST') return json({}, 500);
    if (url.includes('/_apis/connectionData')) return json({authenticatedUser: {id: 'me'}});
    if (/\/iterations\?/.test(url)) return json({value: [{id: 1}, {id: 3}]});
    if (method === 'POST' && /\/threads\?/.test(url)) return json({id: 900 + log.length, comments: [{id: 1}]});
    if (method === 'POST' && /\/comments\?/.test(url)) return json({id: 7});
    if (/\/threads\/55\?/.test(url)) return json({id: 55, comments: [{id: 1}]});
    if (/\/pullrequests\/12\?/.test(url)) return json({pullRequestId: 12, title: 'T', sourceRefName: 'refs/heads/feature/x', targetRefName: 'refs/heads/master', description: 'See https://wiki.example/p/1.', createdBy: {displayName: 'Ann'}});
    if (/\/workitems\?/.test(url) && url.includes('/pullrequests/')) return json({value: [{id: '77'}]});
    if (/wit\/workitems\?ids=77/.test(url)) return json({value: [{id: 77, fields: {'System.Title': 'Story', 'System.WorkItemType': 'User Story', 'Microsoft.VSTS.Common.AcceptanceCriteria': '<ul><li>AC1 works</li></ul>'}}]});
    return json({}, 404);
  }) as typeof fetch;
}

function deps(log: Array<{url: string; method: string; body: any}>, gitLog: string[][], extra: Partial<DevOpsDeps> = {}): DevOpsDeps {
  return {
    root: () => '/repo', dataDir: '/nonexistent',
    git: async (_root, args) => {gitLog.push(args); if (args[0] === 'remote') return 'origin\thttps://dev.azure.com/Org/Proj/_git/repo (fetch)\n'; if (args[0] === 'status') return ''; if (args[0] === 'branch') return 'main\n'; if (args[0] === 'rev-parse') throw new Error('missing'); return '';},
    network: fakeNetwork(log), az: async () => '/usr/bin/az', token: async () => ({ok: true, token: 'tok', expires: Date.now() + 3600_000}),
    ...extra
  };
}

test('status explains a missing Azure CLI and an expired sign-in with the exact login command', async () => {
  const noAz = await createDevOpsService(deps([], [], {az: async () => null})).status();
  assert.equal(noAz.kind, 'no-az');
  assert.match((noAz as {message: string}).message, /Azure CLI \(az\) was not found/);
  const signedOut = await createDevOpsService(deps([], [], {token: async () => ({ok: false, reason: 'signed-out', message: 'expired'})})).status();
  assert.equal(signedOut.kind, 'signed-out');
  assert.match((signedOut as {command: string}).command, /^az login .*--scope 499b84ac-1321-427f-aa17-267ca6975798\/\.default/);
  const unsupported = await createDevOpsService(deps([], [], {git: async () => 'origin\tgit@github.com:a/b.git (fetch)\n'})).status();
  assert.equal(unsupported.kind, 'unsupported');
});

test('checkout refuses uncommitted changes and otherwise creates a tracking branch for the PR source', async () => {
  const dirtyGit: string[][] = [];
  const dirty = await createDevOpsService(deps([], dirtyGit, {git: async (_r, args) => {dirtyGit.push(args); if (args[0] === 'remote') return 'origin\thttps://dev.azure.com/Org/Proj/_git/repo (fetch)\n'; if (args[0] === 'status') return ' M a.ts\n'; return '';}})).checkout({id: 12});
  assert.equal(dirty.ok, false);
  assert.match((dirty as {message: string}).message, /uncommitted changes/);
  assert.ok(!dirtyGit.some(args => args[0] === 'checkout' || args[0] === 'fetch'), 'nothing touched when dirty');
  const gitLog: string[][] = [];
  const result = await createDevOpsService(deps([], gitLog)).checkout({id: 12});
  assert.deepEqual(result, {ok: true, value: {branch: 'feature/x', targetRef: 'origin/master', warning: null}});
  assert.deepEqual(gitLog.find(args => args[0] === 'checkout'), ['checkout', '-b', 'feature/x', '--track', 'origin/feature/x']);
  assert.ok(gitLog.some(args => args[0] === 'fetch' && args.includes('+refs/heads/master:refs/remotes/origin/master')));
  assert.ok(!gitLog.flat().some(arg => arg.includes('tok')), 'token never in argv');
  const envs: Array<Record<string, string> | undefined> = [];
  const authed = await createDevOpsService(deps([], [], {git: async (_r, args, _t, env) => {if (args[0] === 'fetch') envs.push(env); if (args[0] === 'remote') return 'origin\thttps://dev.azure.com/Org/Proj/_git/repo (fetch)\n'; if (args[0] === 'branch') return 'main\n'; if (args[0] === 'rev-parse') throw new Error('missing'); return '';}})).checkout({id: 12});
  assert.equal(authed.ok, true);
  assert.deepEqual(envs[0], {GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraHeader', GIT_CONFIG_VALUE_0: 'Authorization: Bearer tok'});
  const failing = await createDevOpsService(deps([], [], {git: async (_r, args) => {if (args[0] === 'fetch') throw new Error('auth'); if (args[0] === 'remote') return 'origin\thttps://dev.azure.com/Org/Proj/_git/repo (fetch)\n'; return '';}})).checkout({id: 12});
  assert.match((failing as {message: string}).message, /Could not fetch feature\/x from origin/);
});

test('push sends file threads with line context and replies to the thread root; a failure reports what was already sent', async () => {
  const log: Array<{url: string; method: string; body: any}> = [];
  const service = createDevOpsService(deps(log, []));
  const pushed = await service.push({id: 12, items: [
    {kind: 'thread', key: 'a', filePath: 'src/a.ts', line: 4, endLine: 6, content: 'nit: rename this'},
    {kind: 'thread', key: 'b', filePath: null, line: null, endLine: null, content: 'overall looks good'},
    {kind: 'reply', key: 'c', threadId: 55, content: 'fixed, thanks'}
  ]});
  assert.ok(pushed.ok);
  assert.deepEqual(pushed.value.sent.map(r => r.key), ['a', 'b', 'c']);
  assert.equal(pushed.value.error, null);
  const posts = log.filter(entry => entry.method === 'POST');
  assert.deepEqual(posts[0].body.threadContext, {filePath: '/src/a.ts', rightFileStart: {line: 4, offset: 1}, rightFileEnd: {line: 6, offset: 1}});
  assert.equal(posts[0].body.pullRequestThreadContext.iterationContext.secondComparingIteration, 3);
  assert.equal(posts[1].body.threadContext, undefined);
  assert.deepEqual(posts[2].body, {parentCommentId: 1, content: 'fixed, thanks', commentType: 1});

  const failLog: Array<{url: string; method: string; body: any}> = [];
  const partial = await createDevOpsService(deps(failLog, [], {network: fakeNetwork(failLog, '/comments')})).push({id: 12, items: [
    {kind: 'thread', key: 'a', filePath: null, line: null, endLine: null, content: 'one'},
    {kind: 'reply', key: 'b', threadId: 55, content: 'two'}
  ]});
  assert.ok(partial.ok);
  assert.deepEqual(partial.value.sent.map(r => r.key), ['a']);
  assert.match(partial.value.error ?? '', /500/);
});

test('context file holds the PR description, work items with acceptance criteria and description links, privately', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rift-devops-'));
  try {
    const result = await createDevOpsService(deps([], [], {dataDir: dir})).contextFile({id: 12});
    assert.ok(result.ok);
    const text = await readFile(result.value.path, 'utf8');
    assert.match(text, /# Pull request 12: T/);
    assert.match(text, /User Story 77: Story/);
    assert.match(text, /- AC1 works/);
    assert.deepEqual(result.value.links, ['https://wiki.example/p/1']);
    assert.equal((await stat(result.value.path)).mode & 0o777, 0o600);
  } finally {await rm(dir, {recursive: true, force: true});}
});

test('on Windows az.cmd runs through cmd.exe with only safe, quoted parts', () => {
  const cmd = windowsCommand('C:\\Program Files\\Microsoft SDKs\\Azure\\CLI2\\wbin\\az.cmd', ['account', 'get-access-token', '--resource', '499b84ac-1321-427f-aa17-267ca6975798', '--tenant', 'abc-123', '--scope', '499b84ac-1321-427f-aa17-267ca6975798/.default']);
  assert.deepEqual(cmd.args.slice(0, 3), ['/d', '/s', '/c']);
  assert.equal(cmd.args[3], '""C:\\Program Files\\Microsoft SDKs\\Azure\\CLI2\\wbin\\az.cmd" account get-access-token --resource 499b84ac-1321-427f-aa17-267ca6975798 --tenant abc-123 --scope 499b84ac-1321-427f-aa17-267ca6975798/.default"');
  assert.throws(() => windowsCommand('C:\\az.cmd', ['login', 'x&calc']));
  assert.throws(() => windowsCommand('C:\\a"&calc.cmd', ['login']));
  assert.equal(azInstallCommand('win32'), 'winget install -e --id Microsoft.AzureCLI');
});
