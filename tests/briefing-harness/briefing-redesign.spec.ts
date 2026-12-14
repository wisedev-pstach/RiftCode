import {test,expect} from '@playwright/test';
import {contextFixture,nativeContextTerminals} from '../fixtures/context-workspace';
import {generationFixture} from '../fixtures/context-generation';
import {resolve} from 'node:path';
const evidence='/opt/data/output/riftcode/context-workspace/one-click-analysis';
async function open(page:any){await page.getByRole('button',{name:'Context sources',exact:true}).click();const panel=page.locator('rift-context-workspace');await panel.getByRole('tab',{name:'Briefing',exact:true}).click();return panel;}
test('one explicit Analyse sends all saved context, shows briefing and cited file flows without acceptance',async({page})=>{
 await contextFixture(page);const fixture=await generationFixture(page);try{
 const panel=await open(page);expect(fixture.calls.filter(c=>c==='run')).toHaveLength(0);
 await expect(panel.getByRole('combobox',{name:'Analysis provider'})).toBeVisible({timeout:3000});await expect(panel.getByRole('textbox',{name:'Analysis model'})).toBeVisible();
 await panel.getByRole('button',{name:'Add sources',exact:true}).click();await panel.getByRole('textbox',{name:'Context background',exact:true}).fill('SYNTHETIC_ALL_CONTEXT_GOAL');await panel.getByRole('textbox',{name:'Context links',exact:true}).fill('https://example.invalid/spec');await panel.getByRole('button',{name:'Save context',exact:true}).click();await panel.getByRole('tab',{name:'Briefing',exact:true}).click();
 await page.screenshot({path:resolve(evidence,'ready.png')});await panel.getByRole('button',{name:'Analyse',exact:true}).click();await expect(panel.locator('.generated-markdown')).toBeVisible();await expect(panel.getByRole('button',{name:'Accept context'})).toHaveCount(0);await expect(panel.getByRole('checkbox',{name:/future Agent\/Review/})).not.toBeChecked();
 expect(fixture.calls.filter(c=>c==='run')).toHaveLength(1);expect(fixture.calls.filter(c=>c==='accept')).toHaveLength(1);const receipt=await fixture.receipts();expect(receipt).toContain('SYNTHETIC_ALL_CONTEXT_GOAL');expect(receipt).toContain('Linked document supplied by the user');expect(receipt).toContain('Private notes must expire');await page.screenshot({path:resolve(evidence,'briefing.png')});
 await panel.getByRole('tab',{name:'This file',exact:true}).click();await expect(panel.getByRole('heading',{name:'Flows',exact:true})).toBeVisible();await expect(panel.getByText('Trim input and return the note value.',{exact:true})).toBeVisible();await panel.getByRole('button',{name:'Expand context',exact:true}).click();await panel.getByRole('heading',{name:'Flows',exact:true}).scrollIntoViewIfNeeded();await page.screenshot({path:resolve(evidence,'file-flows.png')});
 }finally{await fixture.cleanup();}
});
test('provider/model selection launches nothing, refresh uses fresh context, and cancel preserves the result',async({page})=>{
 await contextFixture(page);
 const fixture=await generationFixture(page);
 try{
  const panel=await open(page);
  const settings=panel.locator('summary').filter({hasText:'Analysis settings'});
  await settings.click();
  await panel.getByRole('combobox',{name:'Analysis provider'}).selectOption('codex');
  await panel.getByRole('textbox',{name:'Analysis model'}).fill('synthetic-model');
  expect(fixture.calls).not.toContain('run');
  await panel.getByRole('button',{name:'Analyse & create context',exact:true}).click();
  await expect(panel.locator('.generated-markdown')).toBeVisible();
  const original=await panel.locator('.provenance').first().innerText();

  await fixture.mode('slow');
  await settings.click();
  await panel.getByRole('button',{name:'Refresh analysis',exact:true}).click();
  await expect.poll(async()=>(await fixture.receipts()).trim().split('\n').length).toBe(2);
  const refreshInput=JSON.parse((await fixture.receipts()).trim().split('\n')[1]).input;
  expect(refreshInput).not.toContain('SYNTHETIC saved understanding');

  await panel.getByRole('button',{name:'Cancel analysis'}).click();
  await expect(panel.locator('.provenance').first()).toHaveText(original,{useInnerText:true});
  await expect.poll(()=>fixture.calls.filter(c=>c==='cancel').length).toBeGreaterThan(0);
 }finally{await fixture.cleanup();}
});
test('provider failure is concise and preserves results',async({page})=>{
 await contextFixture(page);const fixture=await generationFixture(page);try{const panel=await open(page);await panel.getByRole('button',{name:'Analyse',exact:true}).click();await expect(panel.locator('.generated-markdown')).toBeVisible();await expect(panel.getByRole('combobox',{name:'Analysis provider'})).not.toBeVisible();await panel.locator('summary').filter({hasText:'Analysis settings'}).click();await panel.getByRole('button',{name:'Refresh analysis',exact:true}).click();await expect.poll(()=>fixture.calls.filter(c=>c==='accept').length).toBe(2);await expect(panel.getByRole('combobox',{name:'Analysis provider'})).not.toBeVisible();await fixture.mode('fail');await panel.locator('summary').filter({hasText:'Analysis settings'}).click();await panel.getByRole('button',{name:'Refresh analysis',exact:true}).click();await expect(panel.locator('.notice[role="status"]')).toContainText('failed');await expect(panel.locator('.generated-markdown')).toBeVisible();expect(fixture.calls.filter(c=>c==='accept')).toHaveLength(2);await page.screenshot({path:'/opt/data/output/riftcode/context-workspace/result-first-cache/refresh-error-synthetic.png'});}finally{await fixture.cleanup();}
});
test('scope replacement cancels generation and fences the obsolete result',async({page})=>{
 await contextFixture(page);const fixture=await generationFixture(page);try{await fixture.mode('slow');const panel=await open(page);await panel.getByRole('button',{name:'Analyse',exact:true}).click();await expect.poll(()=>fixture.calls.filter(c=>c==='run').length).toBe(1);fixture.invalidateScope();await page.evaluate(()=>{const w=window as any;w.contextRepository={...w.contextRepository,root:'/synthetic/next'};w.contextChanged([]);});await expect(panel.getByRole('heading',{name:'Understand this change'})).toBeVisible();await expect.poll(()=>fixture.calls.filter(c=>c==='cancel').length).toBeGreaterThan(0);expect(fixture.calls.filter(c=>c==='accept')).toHaveLength(0);}finally{await fixture.cleanup();}
});
test('retained native PTYs and xterms survive Context controls and layout without input',async({page})=>{
 await contextFixture(page);const fixture=await nativeContextTerminals(page);try{
 const agent=page.locator('rift-ai-terminal'),review=page.locator('rift-review-chat');await agent.getByRole('button',{name:'Start session',exact:true}).click();await expect(agent.locator('.terminal-surface')).toContainText('CONTEXT_PTY_READY');await agent.getByRole('button',{name:'Dock to bottom',exact:true}).click();await page.getByRole('button',{name:'Open code review',exact:true}).click();
 const ids=[fixture.services.terminal.read(null,0).state?.id,fixture.services.review.read(null,0).state?.id],baseline=fixture.calls.slice();await page.evaluate(()=>{const w=window as any;w.briefingXterms=[...w.__contextXterms.entries()];});
 const panel=await open(page);await panel.getByRole('combobox',{name:'Analysis provider'}).selectOption('codex');await panel.getByRole('button',{name:'Expand context'}).click();await panel.getByRole('button',{name:'Dock context'}).click();
 expect(await page.evaluate(()=>{const w=window as any;return w.briefingXterms.length===1&&w.briefingXterms.every(([host,terminal]:any)=>host.isConnected&&w.__contextXterms.get(host)===terminal&&terminal.element.isConnected);})).toBe(true);expect([fixture.services.terminal.read(null,0).state?.id,fixture.services.review.read(null,0).state?.id]).toEqual(ids);expect(fixture.calls).toEqual(baseline);expect(fixture.services.terminal.read(null,0).data).not.toContain('INPUT=');expect(fixture.services.review.read(null,0).state).toBeNull();await expect(review.locator('.xterm')).toHaveCount(0);
 }finally{await fixture.cleanup();}
});
