import {test, expect} from '@playwright/test';
import {contextFixture} from '../fixtures/context-workspace';

/** Fake Azure DevOps bridge: records what would be sent; nothing leaves the test. */
async function devopsFixture(page: any, status: any = null) {
  await page.addInitScript((forcedStatus: any) => {
    const w = window as any;
    w.devopsCalls = [];
    const pr = {id: 42, title: 'Activity links and filters', author: 'Ann', isDraft: true, source: 'feature/notes', target: 'main', created: new Date(Date.now() - 2 * 86400000).toISOString(), url: 'https://dev.azure.com/o/p/_git/r/pullrequest/42', description: 'Adds links'};
    const other = {...pr, id: 41, title: 'Older change', isDraft: false, source: 'feature/older', author: 'Sam Taylor', mine: true};
    w.rift.devops = {
      status: async () => forcedStatus ?? {kind: 'ready', repository: {org: 'o', project: 'p', repo: 'notes-service', remote: 'origin', webUrl: 'https://dev.azure.com/o/p/_git/r'}, user: 'me'},
      login: async () => ({kind: 'signed-out', message: 'still out', command: 'az login'}),
      pullRequests: async () => ({ok: true, value: [pr, other]}),
      checkout: async (input: any) => {w.devopsCalls.push(['checkout', input.id]); return {ok: true, value: {branch: 'feature/notes', targetRef: 'origin/main', warning: null}};},
      threads: async () => ({ok: true, value: [
        {id: 7, status: 'active', filePath: 'src/notes.ts', line: 1, endLine: 1, side: 'right', comments: [{id: 1, parentId: 0, author: 'Ann', content: 'why is this exported?', date: new Date().toISOString(), mine: false}]},
        {id: 8, status: 'fixed', filePath: null, line: null, endLine: null, side: 'right', comments: [{id: 1, parentId: 0, author: 'Bob', content: 'overall fine', date: new Date().toISOString(), mine: false}, {id: 2, parentId: 1, author: 'Me', content: 'thanks', date: new Date().toISOString(), mine: true}]}
      ]}),
      contextFile: async (input: any) => {w.devopsCalls.push(['context', input.id]); return {ok: true, value: {path: '/private/pr-42.md', label: 'Azure DevOps PR 42 · description', links: ['https://wiki.example/spec']}};},
      push: async (input: any) => {w.devopsCalls.push(['push', input]); return {ok: true, value: {sent: input.items.map((item: any, i: number) => ({key: item.key, threadId: item.kind === 'reply' ? item.threadId : 100 + i, commentId: 2})), error: null}};}
    };
  }, status);
}

test('DevOps mode: pick a PR, see its comments, draft a reply and push only after confirming', async ({page}) => {
  await contextFixture(page);
  await devopsFixture(page);
  await page.goto('/');
  await expect(page.getByRole('button', {name: 'GitHub · coming soon'})).toHaveAttribute('aria-disabled', 'true');

  await page.getByRole('button', {name: 'Azure DevOps pull requests'}).click();
  const panel = page.getByRole('dialog', {name: 'Azure DevOps pull requests'});
  await expect(panel.getByRole('option', {name: /42.*Activity links and filters.*Draft/})).toBeVisible();
  await page.screenshot({path: '/private/tmp/claude-501/s/045315170275/scratchpad/devops-list.png'});
  await panel.getByRole('option', {name: /42/}).click();

  const button = page.getByRole('button', {name: 'Azure DevOps · pull request 42'});
  await expect(button).toBeVisible();
  await expect(button).toHaveClass(/active/);
  expect(await page.evaluate(() => (window as any).devopsCalls.map((c: any) => c[0]))).toEqual(expect.arrayContaining(['checkout', 'context']));
  await expect(page.getByRole('button', {name: 'Context sources'})).toContainText('2');

  await page.getByRole('button', {name: 'Open comments'}).click();
  const drawer = page.locator('.notes-drawer');
  await expect(drawer.getByText('why is this exported?')).toBeVisible();
  await expect(drawer.locator('.remote-note').first().locator('.note-meta')).toContainText('Ann');
  await expect(drawer.getByText('thanks')).toBeVisible();
  await expect(drawer.locator('.remote-note .note-delete')).toHaveCount(0);

  await drawer.locator('.remote-note').first().getByRole('button', {name: 'Reply'}).click();
  await drawer.getByRole('textbox', {name: 'Reply'}).fill('good point, will make it internal');
  await drawer.getByRole('button', {name: 'Save reply'}).click();
  await expect(drawer.getByText('1 not pushed')).toBeVisible();
  expect(await page.evaluate(() => (window as any).devopsCalls.some((c: any) => c[0] === 'push'))).toBe(false);
  await page.screenshot({path: '/private/tmp/claude-501/s/045315170275/scratchpad/devops-comments.png'});

  await drawer.getByRole('button', {name: 'Push 1 to DevOps…'}).click();
  const consent = page.getByRole('dialog', {name: /Push to Azure DevOps/});
  await expect(consent.getByText('good point, will make it internal')).toBeVisible();
  await page.screenshot({path: '/private/tmp/claude-501/s/045315170275/scratchpad/devops-consent.png'});
  await consent.getByRole('button', {name: 'Send 1 to Azure DevOps'}).click();
  await expect(consent).toHaveCount(0);
  const pushed = await page.evaluate(() => (window as any).devopsCalls.find((c: any) => c[0] === 'push')[1]);
  expect(pushed.items).toEqual([expect.objectContaining({kind: 'reply', threadId: 7, content: 'good point, will make it internal'})]);

  await button.click();
  await page.getByRole('button', {name: 'Leave DevOps mode'}).click();
  await expect(page.getByRole('button', {name: 'Azure DevOps pull requests'})).toBeVisible();
});

test('DevOps explains a missing Azure CLI', async ({page}) => {
  await contextFixture(page);
  await devopsFixture(page, {kind: 'no-az', message: 'Azure CLI (az) was not found.'});
  await page.goto('/');
  await page.getByRole('button', {name: 'Azure DevOps pull requests'}).click();
  await expect(page.getByRole('alert')).toContainText('Azure CLI not found');
  await expect(page.getByRole('alert')).toContainText('aka.ms/installazurecli');
});
