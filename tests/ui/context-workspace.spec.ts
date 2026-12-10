import {test,expect,type Page} from '@playwright/test';

async function openFixSources(page:Page){await page.getByRole('button',{name:'Project context',exact:true}).click();const panel=page.locator('rift-context-workspace');await panel.getByRole('tab',{name:/Sources/}).click();return panel;}
async function deferredFixAttachment(page:Page,kind:string){
 await page.evaluate(kind=>{const w=window as any;w.fixPending=[];
  const pending=()=>new Promise((resolve,reject)=>w.fixPending.push({resolve,reject}));
  if(kind==='clipboard')w.rift.saveClipboardImage=pending;
  else if(kind==='picker'){const original=w.rift.context.chooseReference;w.rift.context.chooseReference=async(i:any)=>{const result=await original(i);await pending();return result;};}
  else if(kind==='conversion')File.prototype.arrayBuffer=pending as any;
  else w.rift.saveImageAttachment=pending;
 },kind);
}
async function triggerFixAttachment(page:Page,kind:string){
 const panel=page.locator('rift-context-workspace');
 if(kind==='clipboard')await panel.getByRole('button',{name:'Paste image',exact:true}).click();
 else if(kind==='picker')await panel.getByRole('button',{name:'Add file',exact:true}).click();
 else await panel.getByRole('textbox',{name:'Context background',exact:true}).evaluate(el=>{const data=new DataTransfer();data.items.add(new File(['image'],'pending.png',{type:'image/png'}));el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));});
}
for(const kind of ['clipboard','picker','files','conversion'])for(const outcome of ['resolve','reject'])test(`Clear session discards pending ${kind} ${outcome} and saved or unsaved manual drafts`,async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));let panel=await openFixSources(page);
 await panel.getByRole('textbox',{name:'Context background',exact:true}).fill('Old saved background');await panel.getByRole('textbox',{name:'Context links',exact:true}).fill('any:old');await panel.getByRole('button',{name:'Add file',exact:true}).click();await expect(panel.getByText('Reference.pdf',{exact:true})).toBeVisible();await panel.getByRole('button',{name:'Save context',exact:true}).click();await panel.getByRole('textbox',{name:'Context background',exact:true}).fill('Old unsaved background');
 await deferredFixAttachment(page,kind);await triggerFixAttachment(page,kind);await expect.poll(()=>page.evaluate(()=>(window as any).fixPending.length)).toBe(1);await panel.getByRole('button',{name:'Close context'}).click();
 await page.getByRole('button',{name:'File list options',exact:true}).click();await page.getByRole('button',{name:'Clear review session',exact:true}).click();await page.getByRole('button',{name:'Confirm clear',exact:true}).click();
 expect(await page.evaluate(()=>localStorage.getItem('rift:review-session:/synthetic/notes-service:feature/notes:working-tree:none'))).toBeNull();
 panel=await openFixSources(page);await expect(panel.getByRole('textbox',{name:'Context background',exact:true})).toHaveValue('');await expect(panel.getByRole('textbox',{name:'Context links',exact:true})).toHaveValue('');await expect(panel.locator('.source-row.resource')).toHaveCount(0);
 await page.evaluate(async({kind,outcome})=>{const w=window as any;if(outcome==='reject')w.fixPending[0].reject(new Error('OLD_CLEAR_ATTACHMENT_ERROR'));else w.fixPending[0].resolve(kind==='conversion'?new ArrayBuffer(1):'/synthetic/late-after-clear.png');await new Promise(resolve=>requestAnimationFrame(resolve));},{kind,outcome});
 await expect(panel.locator('.source-row.resource')).toHaveCount(0);await expect(panel).not.toContainText('OLD_CLEAR_ATTACHMENT_ERROR');await expect(panel.getByRole('status')).toContainText('Session cleared');
 await panel.getByRole('button',{name:'Save context',exact:true}).click();expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('rift:review-session:/synthetic/notes-service:feature/notes:working-tree:none')!).workspaceContext)).toEqual({details:'',links:[],resources:[]});expect(errors).toEqual([]);
});
test('Clear session warns when persisted storage cannot be removed and resets in-memory drafts',async({page})=>{
 let panel=await openFixSources(page);await panel.getByRole('textbox',{name:'Context background',exact:true}).fill('Saved background');await panel.getByRole('button',{name:'Save context',exact:true}).click();await panel.getByRole('textbox',{name:'Context background',exact:true}).fill('Unsaved background');await deferredFixAttachment(page,'clipboard');await triggerFixAttachment(page,'clipboard');
 await page.evaluate(()=>{const original=Storage.prototype.removeItem;Storage.prototype.removeItem=function(key){if(key.startsWith('rift:review-session:'))throw new Error('Storage denied');return original.call(this,key);};});await panel.getByRole('button',{name:'Close context'}).click();await page.getByRole('button',{name:'File list options',exact:true}).click();await page.getByRole('button',{name:'Clear review session',exact:true}).click();await page.getByRole('button',{name:'Confirm clear',exact:true}).click();panel=await openFixSources(page);
 await expect(panel.getByRole('status')).toContainText('persisted data could not be removed');await expect(panel.getByRole('textbox',{name:'Context background',exact:true})).toHaveValue('');await page.evaluate(async()=>{(window as any).fixPending[0].resolve('/synthetic/late.png');await new Promise(resolve=>requestAnimationFrame(resolve));});await expect(panel.locator('.source-row.resource')).toHaveCount(0);await expect(panel.getByRole('status')).toContainText('persisted data could not be removed');expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('rift:review-session:/synthetic/notes-service:feature/notes:working-tree:none')!).workspaceContext.details)).toBe('Saved background');
});
async function railFixBounds(page:Page,width:number,column:string){
 const rail=page.locator('.review-panel');await expect(rail).toHaveCSS('grid-column-start',column);
 // Viewport changes animate existing grid tracks for 140ms; observe settled geometry.
 // Keep the same exact width and viewport bounds rather than adding pixel tolerance.
 await expect.poll(async()=>{const r=await rail.boundingBox();return !!r&&r.width===56&&r.x+r.width>=width-2&&r.x+r.width<=width;},{message:'Rail must settle inside the current viewport'}).toBe(true);
 const r=(await rail.boundingBox())!;expect(r.width).toBe(56);expect(r.x+r.width).toBeGreaterThanOrEqual(width-2);expect(r.x+r.width).toBeLessThanOrEqual(width);
 await expect(page.locator('.review-rail small')).toHaveText(['Context','Notes','Agent','Review']);
 for(const button of await page.locator('.review-rail').all()){
  expect(await button.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));})).toBe(true);
  await expect(button.locator('small')).toHaveCSS('writing-mode','vertical-rl');await expect(button.locator('small')).toHaveCSS('text-orientation','upright');
 }
}

import {contextFixture,nativeContextTerminals,nativeContextBackend} from '../fixtures/context-workspace';
test.beforeEach(async({page})=>contextFixture(page));
test('one retained Context docks and expands without replacing App terminals',async({page})=>{
 await expect(page.getByRole('button',{name:'Open context workspace',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Project context',exact:true}).click();
 const panel=page.locator('rift-context-workspace');await expect(panel).toBeVisible();
 await expect(panel.getByRole('heading',{name:'Understand this change',exact:true})).toBeVisible();await expect(panel.getByText('Source changes',{exact:true})).not.toBeVisible();
 await page.evaluate(()=>{(window as any).retainedContext=document.querySelector('rift-context-workspace');(window as any).retainedTerminal=document.querySelector('rift-ai-terminal');});
 await panel.getByRole('button',{name:'Expand context'}).click();
 await expect(page.locator('.workspace')).toHaveClass(/context-full/);
 await panel.getByRole('button',{name:'Dock context'}).click();
 expect(await page.evaluate(()=>document.querySelector('rift-context-workspace')===(window as any).retainedContext&&document.querySelector('rift-ai-terminal')===(window as any).retainedTerminal)).toBe(true);
});

test('generic drafts Save Cancel and failure preserve last saved context',async({page})=>{
 await page.getByRole('button',{name:'Project context',exact:true}).click();const panel=page.locator('rift-context-workspace');
 await panel.getByRole('tab',{name:/Sources/}).click();
 await panel.getByRole('textbox',{name:'Context background',exact:true}).fill('Keep notes private.');
 await panel.getByRole('textbox',{name:'Context links',exact:true}).fill('https://example.org/work/42\ncustom:any-reference\njavascript:alert(1)');
 await panel.getByRole('button',{name:'Add file',exact:true}).click();await expect(panel.getByText('Reference.pdf',{exact:true})).toBeVisible();
 await panel.getByRole('button',{name:'Paste image',exact:true}).click();await expect(panel.getByText('Pasted image',{exact:true})).toBeVisible();
 await panel.getByRole('button',{name:'Expand context'}).click();await panel.getByRole('button',{name:'Close context'}).click();
 await page.getByRole('button',{name:'Project context',exact:true}).click();
 await expect(panel.getByRole('textbox',{name:'Context background',exact:true})).toHaveValue('Keep notes private.');
 await panel.getByRole('button',{name:'Save context',exact:true}).click();
 await panel.getByRole('textbox',{name:'Context background',exact:true}).fill('Unsaved replacement');await panel.getByRole('button',{name:'Cancel edits',exact:true}).click();
 await expect(panel.getByRole('textbox',{name:'Context background',exact:true})).toHaveValue('Keep notes private.');
 await page.evaluate(()=>{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key.startsWith('rift:review-session:'))throw new Error('Quota fixture');return original.call(this,key,value);};});
 await panel.getByRole('textbox',{name:'Context background',exact:true}).fill('Failure must preserve draft');await panel.getByRole('button',{name:'Save context',exact:true}).click();
 await expect(panel.getByRole('status')).toContainText('Could not');
 await expect(panel.getByRole('textbox',{name:'Context background',exact:true})).toHaveValue('Failure must preserve draft');
 await panel.getByRole('button',{name:'Cancel edits',exact:true}).click();
 await expect(panel.getByRole('textbox',{name:'Context background',exact:true})).toHaveValue('Keep notes private.');
});

test('rail bounds observe completed grid transitions without relaxing viewport limits',async({page})=>{
 await page.getByRole('button',{name:'Project context',exact:true}).click();
 await railFixBounds(page,1440,'5');
 const clock=await page.context().newCDPSession(page);
 await clock.send('Animation.enable');
 await clock.send('Animation.setPlaybackRate',{playbackRate:0});
 try{
  // Freeze browser animation time before resize, so protocol/host delays cannot finish the controlled transition.
  await page.evaluate(()=>{(document.querySelector('.workspace') as HTMLElement).style.transitionDuration='2000ms';});
  await page.setViewportSize({width:940,height:900});
  const intermediate=await page.evaluate(()=>{const workspace=document.querySelector('.workspace')!;const animation=workspace.getAnimations().find(a=>(a as CSSTransition).transitionProperty==='grid-template-columns');if(!animation)throw Error('Expected controlled grid transition');animation.pause();animation.currentTime=100;const right=document.querySelector('.review-panel')!.getBoundingClientRect().right;setTimeout(()=>animation.finish(),1000);return right;});
  expect(intermediate).toBeGreaterThan(940);
  await railFixBounds(page,940,'5');
 }finally{await clock.send('Animation.setPlaybackRate',{playbackRate:1});await clock.detach();}
});

test('two real native PTYs and exact xterm objects survive Context transitions with zero input',async({page})=>{
 const fixture=await nativeContextTerminals(page);const agent=page.locator('rift-ai-terminal'),review=page.locator('rift-review-terminal');
 try{
  await agent.getByRole('button',{name:'Start session',exact:true}).click();await expect(agent.locator('.terminal-surface')).toContainText('CONTEXT_PTY_READY');
  await agent.getByRole('button',{name:'Dock to bottom',exact:true}).click();
  const dockHeight=await agent.evaluate(el=>el.getBoundingClientRect().height);
  await page.getByRole('button',{name:'Open code review',exact:true}).click();
  await review.getByRole('button',{name:'Start review session',exact:true}).click();await expect(review.locator('.terminal-surface')).toContainText('CONTEXT_PTY_READY');
  const states={terminal:fixture.services.terminal.read(null,0).state!,review:fixture.services.review.read(null,0).state!};
  // Harness-only observer records real xterm instances; production terminal source is not edited.
  await page.evaluate(()=>{const w=window as any;w.actualXterms=[...w.__contextXterms.entries()];if(w.actualXterms.length!==2)throw new Error('Two actual xterm objects required');
   w.contextRetainedHosts=[document.querySelector('rift-ai-terminal'),document.querySelector('rift-review-terminal')];
   w.contextRetainedXterm=[...document.querySelectorAll('.xterm')];
  });
  const baseline=fixture.calls.slice();
  await page.getByRole('button',{name:'Agent',exact:true}).click();await expect(page.locator('.workspace')).toHaveClass(/terminal-docked/);
  await page.getByRole('button',{name:'Project context',exact:true}).click();const panel=page.locator('rift-context-workspace');
  for(const width of [940,1024,1440]){await page.setViewportSize({width,height:900});await railFixBounds(page,width,'5');await panel.getByRole('button',{name:'Expand context'}).click();await railFixBounds(page,width,'3');await expect(review).toHaveAttribute('inert','');await panel.getByRole('button',{name:'Dock context'}).click();await railFixBounds(page,width,'5');}
  for(let i=0;i<2;i++){await panel.getByRole('button',{name:'Expand context'}).click();await expect(review).toHaveAttribute('inert','');await panel.getByRole('button',{name:'Dock context'}).click();await panel.getByRole('button',{name:'Close context'}).click();await page.getByRole('button',{name:'Project context',exact:true}).click();}
  await panel.getByRole('button',{name:'Close context'}).click();
  expect(await page.evaluate(()=>{const w=window as any;return w.actualXterms.every(([host,terminal]:any)=>host.isConnected&&w.__contextXterms.get(host)===terminal&&terminal.element.isConnected)&&w.__contextXterms.size===2&&w.contextRetainedHosts.every((el:any)=>el.isConnected)&&w.contextRetainedXterm.every((el:any)=>el.isConnected&&el===el.parentElement.querySelector('.xterm'));})).toBe(true);
  expect(fixture.services.terminal.read(null,0).state?.id).toBe(states.terminal.id);expect(fixture.services.review.read(null,0).state?.id).toBe(states.review.id);
  expect(fixture.calls).toEqual(baseline);expect(fixture.calls.filter(c=>c.kind==='start')).toHaveLength(2);console.log('REAL_PTY_RETENTION',JSON.stringify({states,calls:fixture.calls,terminalOutput:fixture.services.terminal.read(null,0).data,reviewOutput:fixture.services.review.read(null,0).data}));
  expect(fixture.services.terminal.read(null,0).data).not.toContain('INPUT=');expect(fixture.services.review.read(null,0).data).not.toContain('INPUT=');
  await page.getByRole('button',{name:'Agent',exact:true}).click();await expect(page.locator('.workspace')).toHaveClass(/terminal-docked/);
 }finally{await fixture.cleanup();}
});

for(const theme of ['dark','light'])for(const width of [940,1024,1440])test(`actual App context ${theme} ${width} compact expanded and Sources`,async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));const external:string[]=[];page.on('request',r=>{if(!r.url().startsWith(new URL(test.info().project.use.baseURL as string).origin)&&!r.url().startsWith('data:'))external.push(r.url());});
 await page.setViewportSize({width,height:900});if(theme==='light')await page.getByRole('button',{name:'Use light theme',exact:true}).click();
 await page.locator('.file-row[title="src/notes.ts"]').click();
 await page.getByRole('button',{name:'Open review notes',exact:true}).click();
 await page.getByRole('button',{name:'Project context',exact:true}).click();const panel=page.locator('rift-context-workspace');
 await panel.getByRole('tab',{name:'This file',exact:true}).click();await expect(panel).toContainText('Local file reference · src/notes.ts');
 await expect(page.locator('.review-rail small')).toHaveText(['Context','Notes','Agent','Review']);
 for(const label of await page.locator('.review-rail small').all()){await expect(label).toHaveCSS('writing-mode','vertical-rl');await expect(label).toHaveCSS('text-orientation','upright');}
 const dock=await panel.boundingBox(),code=await page.locator('.diff-panel').boundingBox();expect(dock!.width).toBeGreaterThanOrEqual(280);expect(code!.width).toBeGreaterThanOrEqual(320);expect(dock!.x+dock!.width).toBeLessThanOrEqual(width-55);
 const hit=await panel.getByRole('button',{name:'Expand context'}).evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));});expect(hit).toBe(true);
 await page.evaluate(()=>{const label=document.createElement('div');label.textContent='SYNTHETIC CONTEXT BRIDGE · ACTUAL APP · NO PROVIDER';label.style.cssText='position:fixed;bottom:3px;left:8px;z-index:9999;font:10px sans-serif;color:#8b98a6;pointer-events:none';document.body.append(label);});
 await page.screenshot({path:`${process.env.RIFT_CONTEXT_EVIDENCE_DIR??'test-results/context-workspace'}/${theme}-${width}-compact.png`});
 const resize=page.getByRole('separator',{name:'Resize context',exact:true});await resize.focus();await page.keyboard.press('Home');await expect(resize).toHaveAttribute('aria-valuenow','280');await page.keyboard.press('ArrowLeft');await expect(resize).toHaveAttribute('aria-valuenow','300');
 await panel.getByRole('button',{name:'Expand context'}).click();await expect(page.locator('.diff-panel')).toHaveAttribute('inert','');
 const fullBounds=await panel.boundingBox();expect(fullBounds!.x+fullBounds!.width).toBeGreaterThanOrEqual(width-57);
 expect(await panel.evaluate(el=>getComputedStyle(el).backgroundColor)).toBe(theme==='light'?'rgb(255, 255, 255)':'rgb(19, 23, 28)');
 await page.screenshot({path:`${process.env.RIFT_CONTEXT_EVIDENCE_DIR??'test-results/context-workspace'}/${theme}-${width}-full.png`});
 await panel.getByRole('button',{name:'Dock context',exact:true}).click();await expect(page.locator('.workspace')).not.toHaveClass(/context-full/);await expect(page.locator('.diff-panel')).toBeVisible();
 await panel.getByRole('tab',{name:/Sources/}).click();await panel.getByRole('textbox',{name:'Context background',exact:true}).fill('<img src=x onerror=alert(1)> Synthetic background');
 await panel.getByRole('textbox',{name:'Context links',exact:true}).fill('https://example.org/a/very/long/reference/with/a/title/that/should/not/overflow');await panel.getByRole('button',{name:'Save context',exact:true}).click();
 await page.setViewportSize({width,height:600});await panel.getByRole('button',{name:'Save context',exact:true}).scrollIntoViewIfNeeded();await expect(panel.getByRole('button',{name:'Save context',exact:true})).toBeVisible();
 await page.screenshot({path:`${process.env.RIFT_CONTEXT_EVIDENCE_DIR??'test-results/context-workspace'}/${theme}-${width}-sources-600.png`});
 await panel.getByRole('button',{name:'Close context'}).click();await expect(page.getByRole('button',{name:'Project context',exact:true})).toBeFocused();
 await page.getByRole('button',{name:'Project context',exact:true}).click();await page.keyboard.press('Escape');await expect(panel).toBeHidden();await expect(page.getByRole('button',{name:'Project context',exact:true})).toBeFocused();
 expect(errors).toEqual([]);expect(external).toEqual([]);
});

test('documents are inert text and retained through modes; source navigation never marks reviewed',async({page})=>{
 await page.locator('.file-row[title="src/notes.ts"]').click();await page.getByRole('button',{name:'Project context',exact:true}).click();const panel=page.locator('rift-context-workspace');
 await panel.locator('summary').filter({hasText:'Documents'}).click();await panel.getByRole('button',{name:'Review guide',exact:true}).click();await expect(panel.locator('pre')).toContainText('<script>');
 await panel.getByRole('button',{name:'Expand context'}).click();await expect(panel.locator('pre')).toContainText('example.invalid');await panel.getByRole('button',{name:'Dock context'}).click();await expect(panel.locator('pre')).toContainText('<script>');
 expect(await page.evaluate(()=>(window as any).contextInjected)).toBeUndefined();await expect(panel.locator('img,script')).toHaveCount(0);
 await panel.getByRole('button',{name:'Back',exact:true}).click();await panel.locator('summary').filter({hasText:'Comparison facts'}).click();await panel.locator('summary').filter({hasText:'Source changes'}).click();await panel.getByRole('button',{name:'src/store.ts',exact:true}).click();await expect(page.locator('.file-row[title="src/store.ts"]')).toHaveClass(/selected/);await expect(page.locator('.count').first()).toHaveText('0/2');
 await panel.getByRole('tab',{name:'This file',exact:true}).click();await expect(panel).toContainText('Local file reference · src/store.ts');
});

test('late file result is discarded and invalidation never leaves a spinner',async({page})=>{
 await page.evaluate(()=>{(window as any).delayFile=true;});await page.locator('.file-row[title="src/notes.ts"]').click();await page.getByRole('button',{name:'Project context',exact:true}).click();const panel=page.locator('rift-context-workspace');await panel.getByRole('tab',{name:'This file',exact:true}).click();await expect.poll(()=>page.evaluate(()=>!!(window as any).resolveFile)).toBe(true);
 await page.evaluate(()=>{const w=window as any;w.oldFile=w.resolveFile;w.delayFile=false;});await page.locator('.file-row[title="src/store.ts"]').click();await expect(panel).toContainText('Local file reference · src/store.ts');await page.evaluate(()=>(window as any).oldFile());await expect(panel).not.toContainText('Local file reference · src/notes.ts');await expect(panel.getByText('Reading file context…',{exact:true})).toHaveCount(0);
});

for(const withSpecs of [false,true])test(`real Context service feeds actual App with optional specs=${withSpecs}`,async({page})=>{
 const fixture=await nativeContextBackend(page,withSpecs);try{
  await page.locator('.file-row[title="src/notes.ts"]').click();await page.getByRole('button',{name:'Project context',exact:true}).click();const panel=page.locator('rift-context-workspace');
  await expect(panel.getByRole('heading',{name:'Understand this change',exact:true})).toBeVisible();
  await panel.getByRole('tab',{name:'This file',exact:true}).click();await expect(panel).toContainText('Local file reference · src/notes.ts');await expect(panel.getByRole('heading',{name:'Understand this change',exact:true})).toBeVisible();
  if(withSpecs){await expect(panel.getByRole('combobox',{name:'Context feature',exact:true})).toBeVisible();await panel.locator('summary').filter({hasText:'Documents'}).click();await expect(panel.getByRole('button',{name:'specs/001-notes/tasks.md',exact:true})).toBeVisible();}
  else await expect(panel.getByRole('combobox',{name:'Context feature',exact:true})).toHaveCount(0);
  await page.screenshot({path:`${process.env.RIFT_CONTEXT_EVIDENCE_DIR??'test-results/context-workspace'}/native-file-summary-specs-${withSpecs}.png`});
  await panel.locator('summary').filter({hasText:'Sources and limitations'}).click();await panel.getByRole('button',{name:'src/notes.ts',exact:true}).click();await expect(panel.locator('pre')).toContainText('export function saveNote');await page.screenshot({path:`${process.env.RIFT_CONTEXT_EVIDENCE_DIR??'test-results/context-workspace'}/native-service-specs-${withSpecs}.png`});
  await panel.getByRole('tab',{name:/Sources/}).click();await panel.getByRole('button',{name:'Add file',exact:true}).click();await expect(panel.getByText('reference.pdf',{exact:true})).toHaveCount(2);
  await expect(panel).toContainText('Reference only');await panel.getByRole('button',{name:'Save context',exact:true}).click();
  await panel.getByRole('button',{name:'Revoke read permission',exact:true}).click();await expect(panel.getByRole('button',{name:'Revoke read permission',exact:true})).toHaveCount(0);await expect(panel.getByText('reference.pdf',{exact:true})).toHaveCount(1);
  expect(fixture.calls).toContain('file');expect(fixture.calls).toContain('document');expect(fixture.calls).toContain('forgetReference');
 }finally{await fixture.cleanup();}
});

test('session-v4 manual context survives migration save reload and old bridge fallback',async({page})=>{
 const saved={details:'Original freeform background',links:['https://example.org/confluence/page','devops:any-reference'],resources:[{path:'/synthetic/reference.pdf',kind:'file',label:'Existing PDF'}]};
 await page.evaluate(data=>localStorage.setItem('rift:review-session:/synthetic/notes-service:feature/notes:working-tree:none',JSON.stringify({version:4,reviewedFiles:['src/store.ts'],notes:[],conversations:[],workspaceContext:data,review:{question:'',result:null,error:null,tone:'professional'}})),saved);await page.reload();
 await page.getByRole('button',{name:'Project context',exact:true}).click();const panel=page.locator('rift-context-workspace');await panel.getByRole('tab',{name:/Sources/}).click();await expect(panel.getByRole('textbox',{name:'Context background',exact:true})).toHaveValue(saved.details);await expect(panel.getByText('Existing PDF',{exact:true})).toBeVisible();
 await panel.getByRole('textbox',{name:'Context background',exact:true}).fill('Changed background');await panel.getByRole('button',{name:'Save context',exact:true}).click();await page.reload();await page.getByRole('button',{name:'Project context',exact:true}).click();await panel.getByRole('tab',{name:/Sources/}).click();await expect(panel.getByRole('textbox',{name:'Context background',exact:true})).toHaveValue('Changed background');await expect(panel.getByRole('textbox',{name:'Context links',exact:true})).toHaveValue(saved.links.join('\n'));
 await page.addInitScript(()=>{delete (window as any).rift.context;});await page.reload();await expect(page.getByRole('button',{name:'Open context workspace',exact:true})).toHaveCount(0);await page.getByRole('button',{name:'Project context',exact:true}).click();await expect(page.getByRole('dialog',{name:'Project context',exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Paste image',exact:true})).toBeVisible();
});

test('late pasted image cannot enter replacement context',async({page})=>{
 await page.locator('.file-row[title="src/notes.ts"]').click();await page.getByRole('button',{name:'Project context',exact:true}).click();const panel=page.locator('rift-context-workspace');await panel.getByRole('tab',{name:/Sources/}).click();await panel.getByRole('textbox',{name:'Context background',exact:true}).fill('Unsaved previous root');
 await page.evaluate(()=>{const w=window as any;w.rift.saveClipboardImage=()=>new Promise(resolve=>w.finishContextImage=resolve);w.rift.chooseRepository=async()=>({...w.contextRepository,root:'/synthetic/other-notes',name:'other-notes',files:[]});});
 await panel.getByRole('button',{name:'Paste image',exact:true}).click();await expect.poll(()=>page.evaluate(()=>!!(window as any).finishContextImage)).toBe(true);await page.getByRole('button',{name:'notes-service',exact:true}).click();await expect(page.getByRole('button',{name:'other-notes',exact:true})).toBeVisible();
 await page.evaluate(()=>(window as any).finishContextImage('/synthetic/previous-image.png'));await expect(panel.getByRole('textbox',{name:'Context background',exact:true})).toHaveValue('');await expect(panel.getByText('Pasted image',{exact:true})).toHaveCount(0);
});

for(const kind of ['none','text','link','file'])test(`generic ${kind}-only manual context is a valid review starting point`,async({page})=>{
 const manual={details:kind==='text'?'Review local note retention.':'',links:kind==='link'?['any:reference/to/context']:[],resources:kind==='file'?[{path:'/synthetic/notes.pdf',kind:'file',label:'Notes PDF'}]:[]};
 await page.evaluate(data=>localStorage.setItem('rift:review-session:/synthetic/notes-service:feature/notes:working-tree:none',JSON.stringify({version:4,reviewedFiles:[],notes:[],conversations:[],workspaceContext:data,review:{question:'',result:null,error:null,tone:'professional'}})),manual);await page.reload();
 await page.getByRole('button',{name:'Project context',exact:true}).click();const panel=page.locator('rift-context-workspace');await expect(panel.getByRole('heading',{name:'Understand this change',exact:true})).toBeVisible();
 if(kind==='text')await expect(panel).toContainText('All saved evidence is included when you explicitly approve changeset analysis.');
 await panel.getByRole('tab',{name:/Sources/}).click();await expect(panel.getByRole('textbox',{name:'Context background',exact:true})).toHaveValue(manual.details);await expect(panel.getByRole('textbox',{name:'Context links',exact:true})).toHaveValue(manual.links.join('\n'));
 if(kind==='file')await expect(panel.getByText('Notes PDF',{exact:true})).toBeVisible();
 if(kind==='link'){await panel.getByRole('button',{name:'Copy reference',exact:true}).click();expect(await page.evaluate(()=>(window as any).copiedContext)).toBe('any:reference/to/context');}
});

test('stale native scope is explicit and Refresh rediscovers rather than reusing authority',async({page})=>{
 await page.addInitScript(()=>{const w=window as any;const file=w.rift.context.file,discover=w.rift.context.discover;w.injectStaleFile=true;w.discoveryInputs=[];w.staleFileInputs=[];w.staleFileReplies=0;
  w.rift.context.file=async(i:any)=>{w.staleFileInputs.push(i);if(!w.injectStaleFile)return file(i);await new Promise(resolve=>w.finishStaleFile=resolve);w.staleFileReplies++;return {ok:false,requestId:i.requestId,code:'stale',message:'changed'};};w.rift.context.discover=async(i:any)=>{w.discoveryInputs.push(i);return discover(i);};});await page.reload();
 await page.locator('.file-row[title="src/notes.ts"]').click();await page.getByRole('button',{name:'Project context',exact:true}).click();const panel=page.locator('rift-context-workspace');await panel.getByRole('tab',{name:'This file',exact:true}).click();await expect.poll(()=>page.evaluate(()=>!!(window as any).finishStaleFile)).toBe(true);await expect(panel.getByText('Reading file context…',{exact:true})).toBeVisible();await page.evaluate(()=>(window as any).finishStaleFile());
 await expect(panel).toContainText('Context changed. Refresh');await expect(panel.getByText('Reading file context…',{exact:true})).toHaveCount(0);expect(await page.evaluate(()=>(window as any).staleFileReplies)).toBe(1);
 await page.evaluate(()=>{(window as any).injectStaleFile=false;});await panel.getByRole('button',{name:'Refresh context',exact:true}).click();await expect(panel).toContainText('Local file reference · src/notes.ts');
 expect(await page.evaluate(()=>(window as any).discoveryInputs.map((i:any)=>Object.keys(i)))).toEqual([['requestId'],['requestId']]);expect(await page.evaluate(()=>(window as any).staleFileInputs.length)).toBe(2);console.log('STALE_SCOPE_REAL_CALLBACKS',await page.evaluate(()=>({discover:(window as any).discoveryInputs.length,file:(window as any).staleFileInputs.length,staleReplies:(window as any).staleFileReplies})));
});

test('feature change cancels late document without leaving a reading spinner',async({page})=>{
 await page.addInitScript(()=>{const w=window as any;const discover=w.rift.context.discover;w.featureDiscoverCalls=0;w.documentInputs=[];w.documentReplies=0;w.featureCancelInputs=[];w.rift.context.discover=async(i:any)=>{w.featureDiscoverCalls++;const r=await discover(i);r.value.features=[{id:'one',title:'Notes',sourceLabel:'Local'},{id:'two',title:'Storage',sourceLabel:'Local'}];r.value.selectedFeatureId='one';return r;};const document=w.rift.context.document;w.rift.context.document=async(i:any)=>{w.documentInputs.push(i);const r=await document(i);await new Promise(resolve=>w.finishOldDocument=resolve);w.documentReplies++;return r;};const cancel=w.rift.context.cancel;w.rift.context.cancel=async(i:any)=>{w.featureCancelInputs.push(i);return cancel(i);};});await page.reload();
 await page.getByRole('button',{name:'Project context',exact:true}).click();const panel=page.locator('rift-context-workspace');await panel.locator('summary').filter({hasText:'Documents'}).click();await panel.getByRole('button',{name:'Review guide',exact:true}).click();await expect.poll(()=>page.evaluate(()=>!!(window as any).finishOldDocument)).toBe(true);await expect(panel.getByText('Reading document…',{exact:true})).toBeVisible();
 await panel.getByRole('combobox',{name:'Context feature',exact:true}).selectOption('two');await page.evaluate(()=>(window as any).finishOldDocument());await expect.poll(()=>page.evaluate(()=>(window as any).documentReplies)).toBe(1);await expect(panel.locator('pre')).toHaveCount(0);await expect(panel.getByText('Reading document…',{exact:true})).toHaveCount(0);await expect(panel.getByRole('combobox',{name:'Context feature',exact:true})).toHaveValue('two');
 const calls=await page.evaluate(()=>{const w=window as any;return {discover:w.featureDiscoverCalls,documents:w.documentInputs.length,replies:w.documentReplies,cancelled:w.featureCancelInputs.some((i:any)=>i.requestId===w.documentInputs[0].requestId)};});expect(calls).toEqual({discover:1,documents:1,replies:1,cancelled:true});console.log('FEATURE_DOCUMENT_REAL_CALLBACKS',calls);
});

for(const replacement of ['repository','comparison'])test(`late file is fenced on ${replacement} replacement without draft leakage`,async({page})=>{
 await page.evaluate(()=>{(window as any).delayFile=true;});await page.locator('.file-row[title="src/notes.ts"]').click();await page.getByRole('button',{name:'Project context',exact:true}).click();const panel=page.locator('rift-context-workspace');await expect.poll(()=>page.evaluate(()=>!!(window as any).resolveFile)).toBe(true);
 await panel.getByRole('tab',{name:/Sources/}).click();await panel.getByRole('textbox',{name:'Context background',exact:true}).fill('Old comparison draft');
 await page.evaluate(replacement=>{const w=window as any;w.oldContextFile=w.resolveFile;w.delayFile=false;w.contextRepository={...w.contextRepository,...(replacement==='repository'?{root:'/synthetic/replacement',name:'replacement'}:{comparisonId:'replacement-comparison',comparisonLabel:'Replacement comparison'}),files:[]};w.contextChanged([]);},replacement);
 await expect(page.locator('.file-row')).toHaveCount(0);await page.evaluate(()=>(window as any).oldContextFile());await expect(panel.getByRole('textbox',{name:'Context background',exact:true})).toHaveValue('');await panel.getByRole('tab',{name:'This file',exact:true}).click();await expect(panel).not.toContainText('Local file reference · src/notes.ts');await expect(panel.getByText('Reading file context…',{exact:true})).toHaveCount(0);
});

for(const kind of ['clipboard','picker','files'])test(`UI fixes Cancel fences pending ${kind} while preserving new edits`,async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));const panel=await openFixSources(page);await deferredFixAttachment(page,kind);await triggerFixAttachment(page,kind);await expect.poll(()=>page.evaluate(()=>(window as any).fixPending.length)).toBe(1);
 await panel.getByRole('button',{name:'Cancel edits',exact:true}).click();await panel.getByRole('textbox',{name:'Context background',exact:true}).fill('New unrelated edit');
 await page.evaluate(()=>(window as any).fixPending[0].resolve('/synthetic/cancelled.png'));
 // A fresh operation must still work: no permanent disabled Sources or loading state.
 await page.evaluate(()=>{const w=window as any;w.rift.saveClipboardImage=async()=>'/synthetic/new.png';});await panel.getByRole('button',{name:'Paste image',exact:true}).click();await expect(panel.getByText('Pasted image',{exact:true})).toHaveCount(1);
 await expect(panel.getByText('Reference.pdf',{exact:true})).toHaveCount(0);await expect(panel.getByText('pending.png',{exact:true})).toHaveCount(0);await expect(panel.getByRole('textbox',{name:'Context background',exact:true})).toHaveValue('New unrelated edit');expect(errors).toEqual([]);
});
for(const kind of ['clipboard','picker','files'])for(const replacement of ['repository','comparison'])test(`UI fixes late ${kind} error after ${replacement} is discarded`,async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));const panel=await openFixSources(page);await deferredFixAttachment(page,kind);await triggerFixAttachment(page,kind);await expect.poll(()=>page.evaluate(()=>(window as any).fixPending.length)).toBe(1);
 await page.evaluate(replacement=>{const w=window as any;w.contextRepository={...w.contextRepository,...(replacement==='repository'?{root:'/synthetic/replacement',name:'replacement'}:{comparisonId:'replacement-comparison',comparisonLabel:'Replacement comparison'}),files:[]};w.contextChanged([]);},replacement);
 await expect(page.locator('.file-row')).toHaveCount(0);await panel.getByRole('textbox',{name:'Context background',exact:true}).fill('Replacement draft');
 await page.evaluate(async()=>{const w=window as any;w.fixPending[0].reject(new Error('OLD_ROOT_ATTACHMENT_ERROR'));await new Promise(resolve=>requestAnimationFrame(resolve));w.rift.saveClipboardImage=async()=>'/synthetic/current.png';});await expect(panel).not.toContainText('OLD_ROOT_ATTACHMENT_ERROR');
 await panel.getByRole('button',{name:'Paste image',exact:true}).click();await expect(panel.getByText('Pasted image',{exact:true})).toHaveCount(1);await expect(panel).not.toContainText('OLD_ROOT_ATTACHMENT_ERROR');await expect(panel.getByRole('textbox',{name:'Context background',exact:true})).toHaveValue('Replacement draft');expect(errors).toEqual([]);
});
for(const kind of ['clipboard','files'])test(`UI fixes concurrent ${kind} additions cap at 20 and Save keeps every visible item`,async({page})=>{
 await page.evaluate(()=>localStorage.setItem('rift:review-session:/synthetic/notes-service:feature/notes:working-tree:none',JSON.stringify({version:4,reviewedFiles:[],notes:[],conversations:[],workspaceContext:{details:'',links:[],resources:Array.from({length:19},(_,i)=>({path:'/synthetic/existing-'+i,kind:'file',label:'Existing '+i}))},review:{question:'',result:null,error:null,tone:'professional'}})));await page.reload();
 const panel=await openFixSources(page);await deferredFixAttachment(page,kind);await triggerFixAttachment(page,kind);await triggerFixAttachment(page,kind);await expect.poll(()=>page.evaluate(()=>(window as any).fixPending.length)).toBe(2);
 await page.evaluate(()=>(window as any).fixPending[0].resolve('/synthetic/accepted.png'));await expect(panel.locator('.source-row.resource')).toHaveCount(20);
 await page.evaluate(()=>(window as any).fixPending[1].resolve('/synthetic/rejected.png'));await expect(panel.getByRole('status')).toContainText('up to 20');await expect(panel.locator('.source-row.resource')).toHaveCount(20);
 await panel.getByRole('button',{name:'Save context',exact:true}).click();expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('rift:review-session:/synthetic/notes-service:feature/notes:working-tree:none')!).workspaceContext.resources.map((r:any)=>r.path))).toEqual([...Array.from({length:19},(_,i)=>'/synthetic/existing-'+i),'/synthetic/accepted.png']);
});

for(const width of [940,1024,1440])test(`UI fixes Agent bottom dock Context rail bounds ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});await page.evaluate(()=>{const label=document.createElement('div');label.textContent='SYNTHETIC CONTEXT BRIDGE · ACTUAL APP · NO PROVIDER';label.style.cssText='position:fixed;bottom:3px;left:8px;z-index:9999;font:10px sans-serif;color:#8b98a6;pointer-events:none';document.body.append(label);});const agent=page.locator('rift-ai-terminal');await agent.getByRole('button',{name:'Dock to bottom',exact:true}).click();await expect(page.locator('.workspace')).toHaveClass(/terminal-docked/);await railFixBounds(page,width,'3');
 await page.getByRole('button',{name:'Project context',exact:true}).click();const panel=page.locator('rift-context-workspace');
 for(const theme of ['dark','light']){
  if(theme==='light')await page.getByRole('button',{name:'Use light theme',exact:true}).click();
  await expect(page.locator('.workspace')).toHaveClass(/terminal-docked/);await railFixBounds(page,width,'5');const dock=(await panel.boundingBox())!;expect(dock.x+dock.width).toBeLessThanOrEqual(width-55);
  await page.screenshot({path:`${process.env.RIFT_CONTEXT_EVIDENCE_DIR??'test-results/context-workspace'}/fix-docked-${width}-${theme}.png`});
  await panel.getByRole('button',{name:'Expand context'}).click();await railFixBounds(page,width,'3');await expect(agent).toHaveAttribute('inert','');expect((await panel.boundingBox())!.x+(await panel.boundingBox())!.width).toBeGreaterThanOrEqual(width-57);
  expect(await panel.getByRole('button',{name:'Dock context'}).evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));})).toBe(true);
  await page.screenshot({path:`${process.env.RIFT_CONTEXT_EVIDENCE_DIR??'test-results/context-workspace'}/fix-full-${width}-${theme}.png`});await panel.getByRole('button',{name:'Dock context'}).click();
 }
 await panel.getByRole('button',{name:'Close context'}).click();await expect(page.locator('.workspace')).toHaveClass(/terminal-docked/);await railFixBounds(page,width,'3');
});
