import {test,expect,type Locator,type Page} from '@playwright/test';
import {contextFixture,nativeContextTerminals} from '../fixtures/context-workspace';
import {mkdir,writeFile} from 'node:fs/promises';
const evidence=process.env.RIFT_TAB_ACTIVITY_EVIDENCE_DIR??'test-results/tab-activity';
const observations:unknown[]=[];
// Seek the browser's actual CSS animation and render a frame; never infer motion from its name.
async function frame(trail:Locator,time:number){return trail.evaluate(async(el,time)=>{
 for(const animation of el.getAnimations()){animation.pause();animation.currentTime=time;}
 await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
 const style=getComputedStyle(el);return {offset:parseFloat(style.strokeDashoffset),dash:style.strokeDasharray.split(',').map(value=>parseFloat(value)),opacity:style.opacity};
},time);}
async function capture(page:Page,name:string){
 const rail=page.locator('.conversation-rail');const box=(await rail.boundingBox())!;
 await page.screenshot({path:`${evidence}/${name}.png`,clip:{x:Math.max(0,box.x-3),y:Math.max(0,box.y-3),width:box.width+6,height:box.height+6}});
}
for(const reduced of [false,true])test(reduced?'fallback reduced motion remains static, labelled and inert':'fallback live sessions visibly orbit for all three providers',async({page})=>{
 await page.emulateMedia({reducedMotion:reduced?'reduce':'no-preference'});
 await contextFixture(page);const native=await nativeContextTerminals(page);
 await page.addInitScript(({root})=>{(window as any).contextRepository.root=root;},{root:native.root});await page.reload();
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 try{
 for(const provider of reduced?['claude']:['claude','codex','opencode']){
  for(const [host,button,label] of [['rift-ai-terminal','Agent','Agent provider'],['rift-review-terminal','Open code review','Review provider']] as const){
   await page.getByRole('button',{name:button,exact:true}).click();await expect(page.locator(host)).toBeAttached();
   if(host==='rift-review-terminal')await page.locator(host).locator('summary').filter({hasText:'Session settings'}).click();
   await page.locator(host).getByRole('combobox',{name:label,exact:true}).selectOption(provider);
   await page.locator(host).getByRole('button',{name:host==='rift-ai-terminal'?'Start session':'Start review session',exact:false}).click();
   await expect.poll(()=>native.services[host==='rift-ai-terminal'?'terminal':'review'].read(null,0).state?.status).toBe('running');
  }
  await page.getByRole('button',{name:'Agent',exact:true}).click();
  const button=page.locator('.conversation-rail'),indicator=button.locator('rift-tab-activity');
  const review=page.locator('.review-mode-rail rift-tab-activity');
  const before=await button.boundingBox(),count=native.calls.length;
  const ids=[native.services.terminal.read(null,0).state!.id,native.services.review.read(null,0).state!.id];
  await page.evaluate(()=>{const w=window as any;w.orbitHosts=[...document.querySelectorAll('rift-ai-terminal,rift-review-terminal')];w.orbitXterms=w.orbitHosts.map((host:any)=>w.__contextXterms.get(host));});
  for(const target of [indicator,review]){
   await expect(target).toHaveAttribute('data-status','session-active');
   await expect(target.getByRole('status')).toContainText('Session active — turn activity unavailable');
   await expect(target).toHaveAttribute('data-attention','false');
   const trail=target.locator('.activity-trail'),a=await frame(trail,0),b=await frame(trail,700);
   observations.push({provider,reduced,slot:target===indicator?'agent':'review',a,b});
   await mkdir(evidence,{recursive:true});await writeFile(`${evidence}/frame-observations-${reduced?'reduced':'normal'}.json`,JSON.stringify(observations,null,2));
   if(reduced){expect(b.offset).toBe(a.offset);expect(a.dash).toEqual([2,4]);}
   else{expect(Math.abs(b.offset-a.offset),'rendered stroke offset must advance around the outline').toBeGreaterThan(20);expect(a.dash).toEqual([16,84]);}
   expect(await target.evaluate(el=>getComputedStyle(el).pointerEvents)).toBe('none');
  }
  expect(before!.width).toBe(38);
  expect((await page.locator('.review-rails').boundingBox())!.width).toBe(44);
  expect(await button.locator('small').evaluate(el=>({writing:getComputedStyle(el).writingMode,orientation:getComputedStyle(el).textOrientation}))).toEqual({writing:'vertical-rl',orientation:'upright'});
  expect(await button.evaluate(el=>{const b=el.getBoundingClientRect();return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));})).toBe(true);
  for(const theme of ['dark','light']){
   if(theme==='light')await page.getByRole('button',{name:'Use light theme',exact:true}).click();
   const trail=indicator.locator('.activity-trail');await frame(trail,0);await capture(page,`${provider}-${reduced?'reduced':'normal'}-${theme}-0`);
   await frame(trail,700);await capture(page,`${provider}-${reduced?'reduced':'normal'}-${theme}-1`);
   if(provider==='claude'&&!reduced)for(let index=0;index<28;index++){await frame(trail,index*100);await capture(page,`orbit-${theme}-${String(index).padStart(2,'0')}`);}
   if(theme==='light')await page.getByRole('button',{name:'Use dark theme',exact:true}).click();
  }
  await page.getByRole('button',{name:'Open code review',exact:true}).click();await page.getByRole('button',{name:'Agent',exact:true}).click();
  expect(await button.boundingBox()).toEqual(before);
  expect(await page.evaluate(()=>{const w=window as any;return w.orbitHosts.every((h:any,i:number)=>document.contains(h)&&w.__contextXterms.get(h)===w.orbitXterms[i]);})).toBe(true);
  expect([native.services.terminal.read(null,0).state!.id,native.services.review.read(null,0).state!.id]).toEqual(ids);
  expect(native.calls.length).toBe(count);expect(native.calls.filter(c=>c.kind==='input')).toEqual([]);
  for(const [host,buttonName] of [['rift-ai-terminal','Agent'],['rift-review-terminal','Open code review']] as const){await page.getByRole('button',{name:buttonName,exact:true}).click();await page.locator(host).getByRole('button',{name:'Stop session',exact:true}).click();}
 }
 expect(errors).toEqual([]);
 }finally{await native.cleanup();}
});
