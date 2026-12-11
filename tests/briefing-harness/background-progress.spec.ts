import {test,expect} from '@playwright/test';
import {contextFixture} from '../fixtures/context-workspace';
import {generationFixture} from '../fixtures/context-generation';
// The background count must move while files are explained, not jump from 0 to done.
test('background progress follows the saved count while the panel stays open',async({page})=>{
 page.on('console',m=>{if(m.text().startsWith('POLLGATE'))console.log(m.text());});await contextFixture(page);const fixture=await generationFixture(page);try{
 await page.evaluate(()=>{const w=window as any;const load=w.briefingNative_load;let done=0;w.briefingNative_load=async(input:unknown)=>{const value=await load(input);if(value?.accepted?.markdown){value.background={done:Math.min(done,10),total:10,running:done<10};done++;}return value;};});
 await page.getByRole('button',{name:'Context sources',exact:true}).click();const panel=page.locator('rift-context-workspace');await panel.getByRole('tab',{name:'Briefing',exact:true}).click();
 await panel.getByRole('button',{name:/^Analyse/}).first().click();await expect(panel.locator('.generated-markdown')).toBeVisible();
 const seen=new Set<string>();
 for(let i=0;i<12&&seen.size<4;i++){const text=await panel.locator('.background-progress').first().innerText({timeout:500}).catch(()=>'');const m=/(\d+) \/ 10/.exec(text);if(m)seen.add(m[0]);if(!/\d+ \/ 10/.test(text)&&seen.size)break;await page.waitForTimeout(1000);}
 expect(seen.size,'the count moves step by step').toBeGreaterThanOrEqual(4);
 }finally{await fixture.cleanup();}
});
