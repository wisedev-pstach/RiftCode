import {test,expect} from '@playwright/test';
import {contextFixture} from '../fixtures/context-workspace';
const evidence='/opt/data/output/riftcode/context-workspace/result-first-cache';
async function saved(page:any){
 await contextFixture(page);
 await page.addInitScript(()=>{
  const w=window as any;w.cacheCalls=[];w.prepareWaiters=[];
  const claim=(text:string)=>({text,evidence:[],uncertainty:'Synthetic UI fixture, not model quality.'});
  w.rift.contextGeneration={load:async({scope}:any)=>({scope,outdated:true,providers:[{id:'claude',available:true,reason:'Synthetic'}],accepted:{scope,id:'saved',fingerprint:'same',provider:'claude',createdAt:1700000000000,label:'SYNTHETIC saved result',selection:{scope,provider:'claude',sourceIds:[],includeBackground:true},included:false,markdown:'# SYNTHETIC briefing\nRead the actual result first.',content:{purpose:claim('Purpose'),priorities:[],files:['src/notes.ts','src/store.ts'].map(path=>({path,role:'Model',what:claim('SYNTHETIC explanation '+path),purpose:claim('Purpose'),placement:claim('Placement'),flows:[],watchFor:claim('Watch')}))}}}),prepare:async(input:any)=>{w.cacheCalls.push('prepare');return await new Promise(resolve=>w.prepareWaiters.push((fingerprint='same')=>resolve({...input,id:'plan',fingerprint,files:[],sources:[],expiresAt:Date.now()+10000})));},generate:async()=>{w.cacheCalls.push('generate');throw Error('Must not regenerate saved cache');},accept:async()=>{w.cacheCalls.push('accept');throw Error('Must not save saved cache');},cancel:async()=>{},setIncluded:async()=>{throw Error('Native inclusion guard fixture');}};
 });await page.reload();await page.getByRole('button',{name:'Project context',exact:true}).click();return page.locator('rift-context-workspace');
}
test('saved results lead, settings reopen without analysis, cached files remain readable during freshness checks',async({page})=>{
 const panel=await saved(page);await expect(panel.getByRole('heading',{name:'SYNTHETIC briefing',exact:true})).toBeVisible();
 await expect(panel.getByRole('combobox',{name:'Analysis provider'})).not.toBeVisible();
 const settings=panel.locator('summary').filter({hasText:'Analysis settings'});await settings.click();await expect(panel.getByRole('combobox',{name:'Analysis provider'})).toBeVisible();expect(await page.evaluate(()=>(window as any).cacheCalls)).toEqual([]);await settings.click();
 await panel.getByRole('tab',{name:'This file',exact:true}).click();await expect(panel.getByText('SYNTHETIC explanation src/notes.ts',{exact:true})).toBeVisible();await expect.poll(()=>page.evaluate(()=>(window as any).cacheCalls.length)).toBe(1);
 await page.screenshot({path:evidence+'/cache-checking-synthetic.png'});await page.evaluate(()=>(window as any).prepareWaiters.shift()());await expect(panel.getByText('Checking saved explanation freshness…',{exact:true})).toHaveCount(0);expect(await page.evaluate(()=>(window as any).cacheCalls)).toEqual(['prepare']);await page.screenshot({path:evidence+'/cache-reused-synthetic.png'});
});
test('late cached file check cannot replace the next file or its freshness state; stale cache stays readable',async({page})=>{
 const panel=await saved(page);await panel.getByRole('tab',{name:'This file',exact:true}).click();await expect.poll(()=>page.evaluate(()=>(window as any).prepareWaiters.length)).toBe(1);
 await page.getByRole('button',{name:/store.ts/}).first().click();await expect(panel.getByText('SYNTHETIC explanation src/store.ts',{exact:true})).toBeVisible();await expect.poll(()=>page.evaluate(()=>(window as any).prepareWaiters.length)).toBe(2);
 await page.evaluate(()=>(window as any).prepareWaiters.shift()('changed'));await expect(panel.getByText('Checking saved explanation freshness…',{exact:true})).toBeVisible();await page.evaluate(()=>(window as any).prepareWaiters.shift()('changed'));await expect(panel.getByText('SYNTHETIC explanation src/store.ts',{exact:true})).toBeVisible();await expect(panel.getByText(/Code or source evidence changed/)).toBeVisible();expect(await page.evaluate(()=>(window as any).cacheCalls)).toEqual(['prepare','prepare']);await page.screenshot({path:evidence+'/stale-synthetic.png'});
});
