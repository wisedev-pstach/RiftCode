import {test,expect} from '@playwright/test';
import {contextFixture} from '../fixtures/context-workspace';
import {generationFixture} from '../fixtures/context-generation';
// The kind filter appears only once a context exists, then filters the Changes list by file kind.
test('Context kind filter appears after analysis and filters the Changes list',async({page})=>{
 await contextFixture(page);const fixture=await generationFixture(page);try{
 await expect(page.getByRole('button',{name:'Filter files by kind'})).toHaveCount(0);
 await page.getByRole('button',{name:'Context sources',exact:true}).click();const panel=page.locator('rift-context-workspace');await panel.getByRole('tab',{name:'Briefing',exact:true}).click();
 await panel.getByRole('button',{name:/^Analyse/}).first().click();await expect(panel.locator('.generated-markdown')).toBeVisible();
 const button=page.getByRole('button',{name:'Filter files by kind'});await expect(button).toBeVisible({timeout:15000});
 await page.screenshot({path:'/private/tmp/claude-501/s/045315170275/scratchpad/kind-button.png'});
 await button.click();await expect(page.getByRole('menu',{name:'File kinds'})).toBeVisible();
 await page.screenshot({path:'/private/tmp/claude-501/s/045315170275/scratchpad/kind-menu.png'});
 await page.keyboard.press('Escape');await page.locator('.kind-backdrop').click({force:true}).catch(()=>{});
 await page.getByRole('button',{name:'Explorer',exact:true}).click();await expect(page.getByRole('button',{name:'Filter files by kind'})).toBeVisible();
 await page.waitForTimeout(600);await page.screenshot({path:'/private/tmp/claude-501/s/045315170275/scratchpad/kind-explorer.png'});
 await page.getByRole('button',{name:'Filter files by kind'}).click();const menu=page.getByRole('menu',{name:'File kinds'});await expect(menu).toBeVisible();
 const side=(await page.locator('.changes-panel').boundingBox())!,box=(await menu.boundingBox())!;expect(box.x).toBeGreaterThanOrEqual(side.x);expect(box.x+box.width).toBeLessThanOrEqual(side.x+side.width+1);
 await page.screenshot({path:'/private/tmp/claude-501/s/045315170275/scratchpad/kind-explorer-menu.png'});
 await menu.getByRole('checkbox',{name:/Data access/}).uncheck();
 await expect(page.locator('.explorer-scope-button + .count')).toHaveText('1/2');await expect(page.getByRole('button',{name:'store.ts'})).toHaveCount(0);await expect(page.locator('.explorer-folder-count').first()).toHaveText('1');
 await page.locator('.kind-backdrop').click({position:{x:5,y:5}});await page.getByRole('button',{name:'Changes',exact:true}).click();
 await expect(page.locator('.all-changes-button + .count')).toHaveText('0/1');
 }finally{await fixture.cleanup();}
});
