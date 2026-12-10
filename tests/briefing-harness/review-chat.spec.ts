import {test, expect} from '@playwright/test';
import {contextFixture} from '../fixtures/context-workspace';

/** Fake reviewer: streams a scripted turn; records what would be sent. */
async function reviewChatFixture(page: any) {
  await page.addInitScript(() => {
    const w = window as any;
    w.reviewChatSent = [];
    let state: any = {revision: 0, provider: null, conversation: null, status: 'idle', startedAt: null, cwd: null, items: []};
    let next = 1;
    const bump = () => {state = {...state, revision: state.revision + 1, items: state.items.map((i: any) => ({...i}))};};
    const push = (item: any) => {state.items.push({...item, id: next++}); bump();};
    const script = (text: string) => {
      const review = text.startsWith('Review the code');
      const steps: Array<() => void> = review ? [
        () => push({kind: 'tool', name: 'Run', detail: 'git diff 876ed13 -- src/notes.ts', status: 'running'}),
        () => {state.items.at(-1).status = 'done'; bump(); push({kind: 'tool', name: 'Read', detail: 'src/notes.ts', status: 'done'});},
        () => push({kind: 'tool', name: 'Search', detail: '"retention" in src', status: 'done'}),
        () => push({kind: 'assistant', text: '## Findings\n\n1. **High** — `src/notes.ts:1` exports the store directly, so callers can mutate notes without the retention check.\n2. **Low** — missing test for an empty note.\n\n## Summary\n\nOne real issue; the rest looks fine.\n\n## PR comment proposals\n\nPR-COMMENT src/notes.ts:1 :: this export lets anyone skip the retention check, can we keep it internal?', live: true}),
        () => {delete state.items.at(-1).live; bump();},
      ] : [
        () => push({kind: 'assistant', text: 'Yes — `src/notes.ts:1` is the only place. Keeping it internal is a one-line change.'}),
      ];
      let i = 0;
      const tick = () => {if (i < steps.length) {steps[i++](); setTimeout(tick, 250);} else {state.status = 'idle'; state.startedAt = null; bump();}};
      setTimeout(tick, 200);
    };
    Object.assign(w.rift, {
      reviewChatSend: async (input: any) => {
        w.reviewChatSent.push(input);
        state.provider = input.provider; state.cwd = '/repo'; state.status = 'working'; state.startedAt = Date.now();
        push({kind: 'user', text: input.text, ...(input.title ? {title: input.title} : {})});
        script(input.text);
      },
      reviewChatRead: async (revision: number) => revision === state.revision ? null : state,
      reviewChatStop: async () => {state.status = 'idle'; push({kind: 'notice', tone: 'info', text: 'Stopped. Send a message to continue the conversation.'});},
      reviewChatReset: async () => {state = {revision: state.revision + 1, provider: null, conversation: null, status: 'idle', startedAt: null, cwd: null, items: []};},
    });
  });
}

test('Review runs as a chat: brief, live steps, findings with clickable references, follow-ups', async ({page}) => {
  await contextFixture(page);
  await reviewChatFixture(page);
  await page.goto('/');
  await page.getByRole('button', {name: 'Open code review', exact: true}).click();
  const review = page.locator('rift-review-chat');
  await expect(review.getByText('Ready when you are')).toBeVisible();
  await expect(review.locator('.xterm')).toHaveCount(0);
  await page.screenshot({path: '/private/tmp/claude-501/s/045315170275/scratchpad/rc-empty.png'});

  await review.getByRole('button', {name: 'Run review', exact: true}).click();
  await expect(review.getByRole('button', {name: 'Stop session'})).toBeVisible();
  await expect(review.locator('.rc-answer')).toContainText('exports the store directly');
  await expect(review.getByRole('button', {name: 'Rerun review', exact: true})).toBeEnabled();
  const sent = await page.evaluate(() => (window as any).reviewChatSent);
  expect(sent).toHaveLength(1);
  expect(sent[0].provider).toBe('claude');
  expect(sent[0].text).toMatch(/^Review the code/);
  expect(sent[0].title).toMatch(/Complete comparison/);
  await expect(review.locator('.rc-tools-head')).toContainText('Read 1 file, searched 1 time, ran 1 command');
  await page.screenshot({path: '/private/tmp/claude-501/s/045315170275/scratchpad/rc-review.png'});

  // A file reference opens the file.
  await review.locator('.rc-answer code.md-ref').first().click();
  await expect(page.locator('.diff-panel, .source-location').first()).toBeVisible();
  await page.getByRole('button', {name: 'Open code review', exact: true}).click();

  // Follow-up from the composer; Enter sends.
  const composer = review.getByRole('textbox', {name: 'Follow-up message'});
  await composer.fill('is that the only place?');
  await composer.press('Enter');
  await expect(review.locator('.rc-user')).toContainText('is that the only place?');
  await expect(review.locator('.rc-answer').last()).toContainText('one-line change');
  expect(await page.evaluate(() => (window as any).reviewChatSent.length)).toBe(2);
  await expect(composer).toHaveValue('');
  await page.screenshot({path: '/private/tmp/claude-501/s/045315170275/scratchpad/rc-followup.png'});

  // Steps expand.
  await review.locator('.rc-tools-head').first().click();
  await expect(review.locator('.rc-tool')).toHaveCount(3);

  // New conversation clears it.
  await review.getByRole('button', {name: 'New conversation'}).click();
  await expect(review.getByText('Ready when you are')).toBeVisible();
});
