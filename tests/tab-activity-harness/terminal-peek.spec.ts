import {test,expect} from '@playwright/test';
import {contextFixture,nativeContextTerminals} from '../fixtures/context-workspace';
const evidence=process.env.RIFT_TAB_ACTIVITY_EVIDENCE_DIR??'test-results/tab-activity';
test('rail preview uses retained public buffer, supports hover focus pin Escape without native side effects',async({page})=>{
 await contextFixture(page);const native=await nativeContextTerminals(page);
 await page.addInitScript(({root})=>{(window as any).contextRepository.root=root;},{root:native.root});await page.reload();
 try{
 const rail=page.getByRole('button',{name:'Agent',exact:true});await rail.hover();
 const peek=page.getByRole('dialog',{name:'Agent terminal preview',exact:true});await expect(peek).toBeVisible();await expect(peek).toContainText('No session');expect(native.calls).toEqual([]);
 await page.getByRole('button',{name:'Pin terminal preview',exact:true}).click();await page.mouse.move(100,100);await expect(peek).toBeVisible();await page.keyboard.press('Escape');await expect(peek).toHaveCount(0);
 await rail.click();await page.locator('rift-ai-terminal').getByRole('button',{name:'Start session',exact:false}).click();await expect.poll(()=>native.services.terminal.read(null,0).data).toContain('PID=');
 await page.getByRole('button',{name:'Back to code',exact:true}).click();
 const count=native.calls.length,id=native.services.terminal.read(null,0).state!.id;
 await rail.focus();await expect(peek).toBeVisible();await expect(peek.locator('pre')).toContainText('PID=');await expect(peek).toContainText('Session active — turn activity unavailable');
 await expect(peek.locator('pre')).not.toContainText('SECRET');await expect(peek).toContainText('Visible terminal output');
 await page.screenshot({path:evidence+'/terminal-preview.png'});
 await page.getByRole('button',{name:'Pin terminal preview',exact:true}).click();await page.mouse.move(100,100);await expect(peek).toBeVisible();
 expect(native.services.terminal.read(null,0).state!.id).toBe(id);expect(native.calls.length).toBe(count);expect(native.calls.filter(c=>c.kind==='input')).toEqual([]);
 await page.keyboard.press('Escape');await expect(peek).toHaveCount(0);
 }finally{await native.cleanup();}
});
