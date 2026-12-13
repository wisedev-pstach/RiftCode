import {test,expect} from '@playwright/test';
import {contextFixture} from '../fixtures/context-workspace';
import {generationFixture} from '../fixtures/context-generation';
// The background count must move while files are explained, not jump from 0 to done.
test('background progress follows the saved count while the panel stays open',async({page})=>{
 await contextFixture(page);const fixture=await generationFixture(page);try{
 await page.evaluate(()=>{
  const w=window as any;
  const app=w.ng.getComponent(document.querySelector('rift-root'));
  const load=w.briefingNative_load;
  const originalScope={repositoryToken:'notes-repo',comparisonToken:'working'};
  const discover=w.rift.context.discover;
  app.contextApi.discover=w.rift.context.discover=async(input:unknown)=>{
   const result=await discover(input);
   if(w.rotateBackgroundScope)result.scope={...originalScope,comparisonToken:'refreshed'};
   return result;
  };
  for(const name of ['briefing','file']){
   const read=w.rift.context[name];
   app.contextApi[name]=async(input:any)=>({...await read(input),scope:input.scope});
  }
  let done=0;
  w.briefingNative_load=async(input:any)=>{
   const value=await load({scope:originalScope});
   const scope=input.scope;
   value.scope=scope;
   if(value?.accepted?.markdown){
    value.accepted={...value.accepted,scope,selection:{...value.accepted.selection,scope}};
    const refreshed=scope.comparisonToken==='refreshed';
    const count=Math.min(done,refreshed?10:4);
    value.background={done:count,total:10,running:count<10};
    done++;
   }
   return value;
  };
 });
 await page.getByRole('button',{name:'Context sources',exact:true}).click();const panel=page.locator('rift-context-workspace');await panel.getByRole('tab',{name:'Briefing',exact:true}).click();
 await panel.getByRole('button',{name:/^Analyse/}).first().click();await expect(panel.locator('.generated-markdown')).toBeVisible();
 const seen=new Set<string>();
 for(let i=0;i<12&&seen.size<4;i++){const text=await panel.locator('.background-progress').first().innerText({timeout:500}).catch(()=>'');const m=/(\d+) \/ 10/.exec(text);if(m)seen.add(m[0]);if(!/\d+ \/ 10/.test(text)&&seen.size)break;await page.waitForTimeout(1000);}
 expect(seen.size,'the count moves step by step').toBeGreaterThanOrEqual(4);
 await page.evaluate(()=>{
  const w=window as any;
  const app=w.ng.getComponent(document.querySelector('rift-root'));
  w.rotateBackgroundScope=true;
  app.repository.set({...app.repository(),updatedAt:Date.now()});
 });
 await expect(panel.getByRole('progressbar',{name:'Files explained'})).toHaveAttribute('value','10',{timeout:15000});
 await expect(panel.getByText('File explanations complete')).toBeVisible();
 }finally{await fixture.cleanup();}
});

test('a rate-limited Codex briefing keeps progress and can resume from Context',async({page})=>{
 await contextFixture(page);
 const fixture=await generationFixture(page);
 try{
  await page.evaluate(()=>{
   const w=window as any;
   const load=w.briefingNative_load;
   w.resumeRequests=[];
   w.briefingNative_resumeBackground=async(input:unknown)=>{w.resumeRequests.push(input);};
   w.briefingNative_load=async(input:unknown)=>{
    const state=await load(input);
    if(state?.accepted?.markdown)state.background=w.resumeRequests.length
     ?{done:3,total:3,running:false}
     :{done:1,total:3,running:false,rateLimited:true};
    return state;
   };
  });
  await page.getByRole('button',{name:'Context sources',exact:true}).click();
  const panel=page.locator('rift-context-workspace');
  await panel.getByRole('tab',{name:'Briefing',exact:true}).click();
  await panel.getByText('Analysis settings', {exact:false}).first().click();
  await panel.getByLabel('Analysis provider').selectOption('codex');
  await panel.getByRole('button',{name:/^Analyse/}).first().click();
  await expect(panel.locator('.generated-markdown')).toBeVisible();
  await expect(panel.getByText('Codex rate limit reached')).toBeVisible();
  await expect(panel.getByRole('progressbar',{name:'Files explained'})).toHaveAttribute('value','1');
  await panel.getByRole('button',{name:'Resume file explanations'}).click();
  await expect(panel.getByText('File explanations complete')).toBeVisible();
  expect(await page.evaluate(()=>(window as any).resumeRequests)).toEqual([
   {scope:{repositoryToken:'notes-repo',comparisonToken:'working'},consent:true}
  ]);
 }finally{await fixture.cleanup();}
});
