import {test,expect} from '@playwright/test';
import {contextFixture,nativeContextTerminals} from '../fixtures/context-workspace';
const evidence=process.env.RIFT_TAB_ACTIVITY_EVIDENCE_DIR??'test-results/tab-activity';
const diagnostics=new WeakMap<any,{errors:string[];external:string[]}>();
test.beforeEach(async({page})=>{await page.addInitScript(()=>document.addEventListener('DOMContentLoaded',()=>{const label=document.createElement('div');label.textContent='FIXTURE · actual App / harmless PTY · structured turn events synthetic';label.style.cssText='position:fixed;bottom:2px;left:4px;z-index:9999;font:9px monospace;background:#17212d;color:#fff;padding:2px 4px;pointer-events:none';document.body.append(label);}));const d={errors:[] as string[],external:[] as string[]};diagnostics.set(page,d);page.on('pageerror',e=>d.errors.push(e.message));page.on('request',r=>{if(!r.url().startsWith('http://127.0.0.1:4197/')&&!r.url().startsWith('data:'))d.external.push(r.url());});});
test.afterEach(async({page},info)=>{const d=diagnostics.get(page)!;await info.attach('diagnostics',{body:JSON.stringify(d),contentType:'application/json'});expect(d.errors).toEqual([]);expect(d.external).toEqual([]);});
for(const provider of ['claude','codex','opencode'])test(`retained slots ${provider}: honest active and structured attention`,async({page})=>{
 await contextFixture(page);const native=await nativeContextTerminals(page);
 await (await import('node:fs/promises')).appendFile(native.root+'/harmless-context-fixture', '\nprocess.on("SIGUSR1",()=>process.exit(0));\n');
 await page.addInitScript(({root})=>{(window as any).contextRepository.root=root;},{root:native.root});await page.reload();
 try{
 for(const [slot,host,button] of [['terminal','rift-ai-terminal','Agent'],['review','rift-review-terminal','Open code review']] as const){
 await page.getByRole('button',{name:button,exact:true}).click();await expect(page.locator(host)).toBeAttached();
 await page.locator(host).getByRole('combobox',{name:slot==='review'?'Review provider':'Agent provider',exact:true}).selectOption(provider);
 await page.locator(host).getByRole('button',{name:slot==='review'?'Start review session':'Start session',exact:false}).click();
 await expect(page.locator(host).locator('.terminal-status')).toContainText('running');
 }
 const snapshot=await page.evaluate(()=>{const w=window as any;w.activityHosts=[...document.querySelectorAll('rift-ai-terminal,rift-review-terminal')];w.activityXterms=w.activityHosts.map((h:any)=>w.__contextXterms.get(h));return true;});expect(snapshot).toBe(true);
 const ids=[native.services.terminal.read(null,0).state!.id,native.services.review.read(null,0).state!.id];const counts=native.calls.length;
 await page.getByRole('button',{name:'Agent',exact:true}).click();
 const review=page.locator('.review-mode-rail rift-tab-activity');await expect(review).toHaveAttribute('data-status','session-active');
 await page.evaluate(()=>{const w=window as any;const c=w.ng.getComponent(document.querySelector('.review-mode-rail rift-tab-activity'));w.activityEvent={root:c.root,sessionId:c.session.id,runId:'synthetic-turn',sequence:1,status:'working'};c.activity=w.activityEvent;c.ngOnChanges();w.ng.applyChanges(c);});
 await expect(review).toHaveAttribute('data-status','working');
 const trail=review.locator('.activity-trail');const a=await trail.evaluate(el=>getComputedStyle(el).strokeDashoffset);await page.waitForTimeout(180);const b=await trail.evaluate(el=>getComputedStyle(el).strokeDashoffset);expect(a).not.toBe(b);
 await page.screenshot({path:`${evidence}/working-${provider}.png`});
 for(let frame=0;frame<3;frame++){await page.screenshot({path:`${evidence}/orbit-${provider}-${frame}.png`});await page.waitForTimeout(160);}
 await page.evaluate(()=>{const w=window as any,c=w.ng.getComponent(document.querySelector('.review-mode-rail rift-tab-activity'));c.activity={...w.activityEvent,sequence:2,status:'completed'};c.ngOnChanges();w.ng.applyChanges(c);});
 await expect(review).toHaveAttribute('data-attention','true');await page.screenshot({path:`${evidence}/completed-${provider}.png`});await page.getByRole('button',{name:'Agent',exact:true}).click();await expect(review).toHaveAttribute('data-attention','true');
 await page.getByRole('button',{name:'Open code review',exact:true}).click();await expect(review).toHaveAttribute('data-attention','false');
 await page.getByRole('button',{name:'Agent',exact:true}).click();await expect(review).toHaveAttribute('data-attention','false');
 await page.evaluate(()=>{const w=window as any;const app=w.ng.getComponent(document.querySelector('rift-root'));app.dockTerminal();w.ng.applyChanges(app);});
 await page.getByRole('button',{name:'Project context',exact:true}).click();await page.getByRole('button',{name:'Close context',exact:true}).click();
 expect(await page.evaluate(()=>{const w=window as any;return w.activityHosts.every((h:any,i:number)=>document.contains(h)&&w.__contextXterms.get(h)===w.activityXterms[i]);})).toBe(true);
 expect([native.services.terminal.read(null,0).state!.id,native.services.review.read(null,0).state!.id]).toEqual(ids);expect(native.calls.length).toBe(counts);
 // Real harmless child exit, not output silence or model completion.
 const pid=Number(/PID=(\d+)/.exec(native.services.review.read(null,0).data)![1]);process.kill(pid,'SIGUSR1');
 await expect(review).toHaveAttribute('data-status','ended');await expect(review).toHaveAttribute('data-attention','true');await expect(review.getByRole('status')).toContainText('Session ended');
 await page.screenshot({path:`${evidence}/native-ended-${provider}.png`});
 expect(native.calls.length).toBe(counts);
 }finally{await native.cleanup();}
});
for(const width of [940,1440])for(const theme of ['light','dark'])test(`outline geometry ${width} ${theme}`,async({page})=>{
 await contextFixture(page);await page.setViewportSize({width,height:900});if(theme==='light')await page.getByRole('button',{name:'Use light theme',exact:true}).click();
 const button=page.locator('.conversation-rail');const before=await button.boundingBox();
 await page.evaluate(()=>{const w=window as any,c=w.ng.getComponent(document.querySelector('.conversation-rail rift-tab-activity'));c.starting=true;c.ngOnChanges();w.ng.applyChanges(c);});
 await expect(button.locator('rift-tab-activity')).toHaveAttribute('data-status','starting');expect(await button.boundingBox()).toEqual(before);
 expect(await button.evaluate(el=>{const b=el.getBoundingClientRect();return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));})).toBe(true);
 expect(await button.locator('small').evaluate(el=>getComputedStyle(el).writingMode)).toBe('vertical-rl');
 await page.screenshot({path:`${evidence}/outline-${width}-${theme}.png`});
});
test('reduced motion is static with non-colour accessible status',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});await contextFixture(page);
 await page.evaluate(()=>{const w=window as any,c=w.ng.getComponent(document.querySelector('.conversation-rail rift-tab-activity'));c.starting=true;c.ngOnChanges();w.ng.applyChanges(c);});
 const indicator=page.locator('.conversation-rail rift-tab-activity');await expect(indicator.getByRole('status')).toContainText('Starting session');
 expect(await indicator.locator('.activity-trail').evaluate(el=>getComputedStyle(el).animationName)).toBe('none');
 expect(await indicator.evaluate(el=>getComputedStyle(el).pointerEvents)).toBe('none');
});