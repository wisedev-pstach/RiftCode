import {test,expect,type Locator,type Page} from '@playwright/test';
import {contextFixture,nativeContextTerminals} from '../fixtures/context-workspace';
import {mkdir,writeFile} from 'node:fs/promises';
const evidence=process.env.RIFT_TAB_ACTIVITY_EVIDENCE_DIR??'test-results/tab-activity';
// Actual browser animation sampling, not an animation-name assertion.
async function frame(trail:Locator,time:number){return trail.evaluate(async(el,time)=>{
 for(const animation of el.getAnimations()){animation.pause();animation.currentTime=time;}
 await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
 const style=getComputedStyle(el);return {offset:parseFloat(style.strokeDashoffset),dash:style.strokeDasharray.split(',').map(value=>parseFloat(value))};
},time);}
async function solidGreen(trail:Locator){
 const style=await trail.evaluate(el=>{const s=getComputedStyle(el);return {dash:s.strokeDasharray,stroke:s.stroke,opacity:s.opacity,animation:s.animationName,radius:el.getAttribute('rx')};});
 expect(style).toEqual({dash:'none',stroke:'rgb(117, 203, 168)',opacity:'1',animation:'none',radius:'4'});
 return style;
}
async function capture(page:Page,name:string){
 const box=(await page.locator('.review-mode-rail').boundingBox())!;
 await page.screenshot({path:`${evidence}/${name}.png`,clip:{x:box.x,y:box.y,width:box.width,height:box.height}});
}
for(const reduced of [false,true])test(reduced?'processing-only reduced motion':'processing-only normal motion',async({page})=>{
 await mkdir(evidence,{recursive:true});await page.emulateMedia({reducedMotion:reduced?'reduce':'no-preference'});
 await contextFixture(page);const native=await nativeContextTerminals(page);
 await page.addInitScript(({root})=>{(window as any).contextRepository.root=root;},{root:native.root});await page.reload();
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 try{
 for(const [host,button] of [['rift-ai-terminal','Agent'],['rift-review-chat','Open code review']] as const){
  await page.getByRole('button',{name:button,exact:true}).click();await expect(page.locator(host)).toBeAttached();
  await page.locator(host).getByRole('button',{name:host==='rift-ai-terminal'?'Start session':'Start review session',exact:false}).click();
  await expect.poll(()=>native.services[host==='rift-ai-terminal'?'terminal':'review'].read(null,0).state?.status).toBe('running');
 }
 await page.getByRole('button',{name:'Agent',exact:true}).click();
 const button=page.locator('.conversation-rail'),agent=button.locator('rift-tab-activity'),review=page.locator('.review-mode-rail rift-tab-activity');
 const before=await button.boundingBox(),count=native.calls.length;
 const ids=[native.services.terminal.read(null,0).state!.id,native.services.review.read(null,0).state!.id];
 await page.evaluate(()=>{const w=window as any;w.orbitHosts=[...document.querySelectorAll('rift-ai-terminal,rift-review-chat')];w.orbitXterms=w.orbitHosts.map((host:any)=>w.__contextXterms.get(host));});
 for(const target of [agent,review]){
  await expect(target).toHaveAttribute('data-status','session-active');await expect(target.getByRole('status')).toContainText('Session active — turn activity unavailable');
  const trail=target.locator('.activity-trail');expect((await frame(trail,700)).offset).toBe((await frame(trail,0)).offset);
  expect(await target.evaluate(el=>getComputedStyle(el).pointerEvents)).toBe('none');
 }
 await capture(page,`${reduced?'reduced':'normal'}-idle`);
 // Renderer-only structured seam: visual proof, NOT authenticated provider processing evidence.
 async function event(status:string,sequence:number,reason?:string){await page.evaluate(({status,sequence,reason})=>{const w=window as any,c=w.ng.getComponent(document.querySelector('.review-mode-rail rift-tab-activity'));c.activity={root:c.root,sessionId:c.session.id,runId:'visual-fixture',sequence,status,reason};c.ngOnChanges();w.ng.applyChanges(c);},{status,sequence,reason});}
 await event('working',1,'request-submitted');await expect(review).toHaveAttribute('data-status','starting');
 {const s0=await frame(review.locator('.activity-trail'),0),s1=await frame(review.locator('.activity-trail'),700);if(reduced)expect(s1.offset).toBe(s0.offset);else expect(Math.abs(s1.offset-s0.offset)).toBeGreaterThan(20);}
 await event('working',2);await expect(review).toHaveAttribute('data-status','working');
 const trail=review.locator('.activity-trail'),a=await frame(trail,0),b=await frame(trail,700);
 if(reduced){expect(b.offset).toBe(a.offset);expect(a.dash).toEqual([2,4]);}else expect(Math.abs(b.offset-a.offset)).toBeGreaterThan(20);
 await writeFile(`${evidence}/${reduced?'reduced':'normal'}-observations.json`,JSON.stringify({fixture:'actual App + harmless PTY; processing event renderer seam only',a,b},null,2));
 if(!reduced)for(let i=0;i<28;i++){await frame(trail,i*100);await capture(page,`working-${String(i).padStart(2,'0')}`);}
 await event('response-observed',3);await expect(review).toHaveAttribute('data-status','response-observed');await expect(review.getByRole('status')).toContainText('Response received — check result');await expect(review.locator('.activity-dot')).toHaveText('✓');await expect(review.locator('.activity-dot')).toBeVisible();await expect(review).toHaveAttribute('data-attention','true');
 const response=await solidGreen(trail);expect((await frame(trail,700)).offset).toBe((await frame(trail,0)).offset);await capture(page,`${reduced?'reduced':'normal'}-response`);
 await writeFile(`${evidence}/${reduced?'reduced':'normal'}-response-style.json`,JSON.stringify(response,null,2));
 await page.getByRole('button',{name:'Agent',exact:true}).click();await expect(review).toHaveAttribute('data-attention','true');
 await page.getByRole('button',{name:'Open code review',exact:true}).click();await expect(review).toHaveAttribute('data-attention','false');
 await page.getByRole('button',{name:'Agent',exact:true}).click();await expect(review).toHaveAttribute('data-attention','false');await expect(review.locator('.activity-dot')).toBeVisible();
 await solidGreen(trail);
 for(const rail of [button,page.locator('.review-mode-rail')]){
  await rail.hover();await rail.focus();await page.waitForTimeout(250);
  await expect(page.locator('rift-terminal-peek')).toHaveCount(0);
  await expect(page.getByRole('dialog',{name:/terminal preview/})).toHaveCount(0);
  await expect(rail).toHaveAttribute('title',/Session active|Response received/);await expect(rail).toHaveAttribute('aria-description',/Session active|Response received/);
 }
 await event('waiting',4,'approval-request-observed');await expect(review.getByRole('status')).toContainText('Approval request observed');await expect(review.locator('.activity-dot')).toHaveText('!');expect(await trail.evaluate(el=>getComputedStyle(el).stroke)).toBe('rgb(223, 179, 107)');
 await event('completed',5);await solidGreen(trail);await expect(review.getByRole('status')).toContainText('Finished processing');await expect(review.locator('.activity-dot')).toHaveText('✓');expect((await frame(trail,700)).offset).toBe((await frame(trail,0)).offset);await capture(page,`${reduced?'reduced':'normal'}-finished`);
 await event('working',6);await event('unknown',7);await event('unknown',7);await expect(review).toHaveAttribute('data-status','session-active');expect((await frame(trail,700)).offset).toBe((await frame(trail,0)).offset);
 // A clean CLI exit is lifecycle evidence, never a green response/success check.
 const ended=await page.evaluate(()=>{const w=window as any,host=document.querySelector('.review-mode-rail rift-tab-activity')!,c=w.ng.getComponent(host);c.activity=null;c.session={...c.session,status:'exited',exitCode:0};c.ngOnChanges();w.ng.applyChanges(c);const style=getComputedStyle(host.querySelector('.activity-trail')!);return {status:c.state.status,label:c.state.label,mark:host.querySelector('.activity-dot')!.textContent,stroke:style.stroke,animation:style.animationName};});
 expect(ended.status).toBe('ended');expect(ended.label).toContain('Session ended');expect(ended.mark).not.toBe('✓');expect(ended.stroke).not.toBe('rgb(117, 203, 168)');expect(ended.animation).toBe('none');
 expect(before!.width).toBe(38);expect((await page.locator('.review-rails').boundingBox())!.width).toBe(44);
 expect(await button.locator('small').evaluate(el=>({writing:getComputedStyle(el).writingMode,orientation:getComputedStyle(el).textOrientation}))).toEqual({writing:'vertical-rl',orientation:'upright'});
 expect(await button.evaluate(el=>{const b=el.getBoundingClientRect();return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));})).toBe(true);
 expect(await button.boundingBox()).toEqual(before);
 expect(await page.evaluate(()=>{const w=window as any;return w.orbitHosts.every((h:any,i:number)=>document.contains(h)&&w.__contextXterms.get(h)===w.orbitXterms[i]);})).toBe(true);
 expect([native.services.terminal.read(null,0).state!.id,native.services.review.read(null,0).state!.id]).toEqual(ids);expect(native.calls.length).toBe(count);expect(native.calls.filter(c=>c.kind==='input')).toEqual([]);expect(errors).toEqual([]);
 }finally{await native.cleanup();}
});
