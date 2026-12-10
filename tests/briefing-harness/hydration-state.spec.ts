import {test,expect,type Page} from '@playwright/test';
import {contextFixture,nativeContextTerminals} from '../fixtures/context-workspace';
import {resolve} from 'node:path';

// Actual App + harmless real PTYs; saved-state and legacy model RPC boundaries are synthetic.
async function fixture(page:Page,mode:'pending'|'failed'|'ready'|'mismatch'='pending',included=true,deferredStage:'discovery'|'load'='load'){
 await contextFixture(page);const terminals=await nativeContextTerminals(page);
 const submissions:string[]=[];await page.exposeFunction('hydrationSubmit',async(id:string,text:string)=>{submissions.push(text);await terminals.services.review.submitReview(id,text);});
 await page.addInitScript(({mode,included,deferredStage})=>{
  const w=window as any;w.rift.terminalSubmitReview=w.hydrationSubmit;w.hydrationCalls=[];w.modelCalls=[];w.pendingHydration=[];w.hydrationMode=mode;w.hydrationSettled=0;
  const defer=async(state:any)=>{try{await new Promise<void>((resolve,reject)=>w.pendingHydration.push({resolve,reject,state}));}finally{w.hydrationSettled++;}};
  const original=w.rift.context.discover;
  w.rift.context.discover=async(i:any)=>{if(deferredStage==='discovery'&&w.hydrationMode==='pending')await defer(null);const result=await original(i);result.scope={repositoryToken:w.contextRepository.root,comparisonToken:w.contextRepository.comparisonId};return result;};
  for(const name of ['briefing','file','document','refresh']){const original=w.rift.context[name];w.rift.context[name]=async(i:any)=>{const result=await original(i);if(result.ok)result.scope=i.scope??{repositoryToken:w.contextRepository.root,comparisonToken:w.contextRepository.comparisonId};return result;};}
  const blocked=async()=>{throw Error('Synthetic fixture: no generation permitted');};
  w.rift.runAgent=async(...args:any[])=>{w.modelCalls.push(args);throw Error('Synthetic model boundary: no provider');};
  w.rift.contextGeneration={prepare:blocked,generate:blocked,accept:blocked,setIncluded:blocked,cancel:async()=>{},load:async({scope}:any)=>{
   w.hydrationCalls.push({...scope});
   const claim={text:'SYNTHETIC SAVED '+scope.repositoryToken,evidence:[{path:'src/notes.ts',line:1}],uncertainty:'Fixture, not provider evidence'};
   const state={scope,outdated:true,providers:[],accepted:{id:'fixture-'+w.hydrationCalls.length,scope,selection:{scope,provider:'claude',sourceIds:[],includeBackground:false},fingerprint:'synthetic',label:'SYNTHETIC saved provenance',provider:'claude',createdAt:1700000000000,included,content:{purpose:claim,priorities:[],files:[]}}};
   if(w.hydrationMode==='failed')throw Error('Synthetic unavailable saved cache');
   if(w.hydrationMode==='mismatch')state.accepted.scope={...scope,repositoryToken:'foreign'};
   if(w.hydrationMode==='pending'&&deferredStage==='load')await defer(state);
   return state;
  }};
 },{mode,included,deferredStage});await page.reload();
 await expect.poll(()=>page.evaluate(stage=>stage==='discovery'?(window as any).pendingHydration.length:(window as any).hydrationCalls.length,deferredStage)).toBe(1);
 expect(terminals.calls).toEqual([]);
 await page.evaluate(()=>{const label=document.createElement('div');label.textContent='SYNTHETIC FIXTURE · HARMLESS PTY BOUNDARY · NO MODEL';label.style.cssText='position:fixed;bottom:0;left:210px;z-index:9999;font:10px sans-serif;background:var(--ws-surface);color:var(--ws-text)';document.body.append(label);});
 return {...terminals,submissions};
}
async function appValue(page:Page,expression:string){return page.evaluate(expression=>{const w=window as any;const app=w.ng.getComponent(document.querySelector('rift-root'));return new Function('app',`return (${expression})`)(app);},expression);}
async function openReadiness(page:Page){await page.getByRole('button',{name:'Context status',exact:true}).click();}
async function continueWithout(page:Page){await openReadiness(page);await page.getByRole('button',{name:'Continue without saved agent context',exact:true}).click();}
async function startReview(page:Page){const agent=page.locator('rift-ai-terminal'),review=page.locator('rift-review-terminal');await agent.getByRole('button',{name:'Start session',exact:true}).click();await expect(agent.locator('.terminal-surface')).toContainText('CONTEXT_PTY_READY');await agent.getByRole('button',{name:'Dock to bottom',exact:true}).click();await page.getByRole('button',{name:'Open code review',exact:true}).click();await review.getByRole('button',{name:'Start review session',exact:true}).click();await expect(review.getByRole('button',{name:'Run review',exact:true})).toBeEnabled();return review;}

for(const stage of ['discovery','load'] as const)for(const outcome of ['reject','resolve'] as const)test(`local-only recovery fences late ${stage} ${outcome} and permits an explicit retry`,async({page})=>{
 const terminals=await fixture(page,'pending',true,stage);try{
  await startReview(page);const baseline=[...terminals.calls];
  const ids={terminal:terminals.services.terminal.read(null,0).state?.id,review:terminals.services.review.read(null,0).state?.id};
  expect(ids.terminal).toBeTruthy();expect(ids.review).toBeTruthy();
  await page.evaluate(()=>{const w=window as any;w.recoveryXterms=[...w.__contextXterms.entries()];});
  const choice=()=>appValue(page,'({status:app.generatedHydration().status,ready:app.generatedContextReady(),context:app.currentGeneratedContext()})');
  await continueWithout(page);
  expect(await choice()).toEqual({status:'local-only',ready:true,context:null});
  await page.evaluate(outcome=>{const p=(window as any).pendingHydration[0];if(outcome==='reject')p.reject(Error('Synthetic late failure'));else p.resolve();},outcome);
  await expect.poll(()=>page.evaluate(()=>(window as any).hydrationSettled)).toBe(1);
  // Drain the actual App continuation, not merely the native boundary promise.
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,50)));
  expect(await choice()).toEqual({status:'local-only',ready:true,context:null});
  expect(await appValue(page,'app.generatedState')).toBe(null);
  expect(await appValue(page,'app.withWorkspaceContext("explicit future prompt")')).not.toContain('SYNTHETIC SAVED');
  expect(terminals.calls).toEqual(baseline);expect(terminals.submissions).toEqual([]);expect(await page.evaluate(()=>(window as any).modelCalls)).toEqual([]);
  // A later user-initiated Context load must not inherit the abandoned rejected promise.
  await page.evaluate(()=>{(window as any).hydrationMode='ready';});
  await page.getByRole('button',{name:'Project context',exact:true}).click();
  await expect.poll(()=>appValue(page,'app.generatedState?.accepted?.included')).toBe(true);
  expect(await choice()).toEqual({status:'local-only',ready:true,context:null});
  expect(await appValue(page,'app.withWorkspaceContext("explicit future prompt")')).not.toContain('SYNTHETIC SAVED');
  expect(await page.evaluate(()=>{const w=window as any;return w.recoveryXterms.length===2&&w.recoveryXterms.every(([host,term]:any[])=>host.isConnected&&w.__contextXterms.get(host)===term);})).toBe(true);
  expect(terminals.services.terminal.read(null,0).state?.id).toBe(ids.terminal);expect(terminals.services.review.read(null,0).state?.id).toBe(ids.review);
  expect(terminals.calls).toEqual(baseline);expect(terminals.submissions).toEqual([]);expect(await page.evaluate(()=>(window as any).modelCalls)).toEqual([]);
 }finally{await terminals.cleanup();}
});

for(const outcome of ['reject','resolve'] as const)test(`abandoned load ${outcome} cannot settle or clear a newer explicit retry`,async({page})=>{
 const terminals=await fixture(page);try{
  await continueWithout(page);
  await page.evaluate(()=>{const w=window as any,a=w.ng.getComponent(document.querySelector('rift-root'));w.retryOutcome='pending';void a.contextGenerationApi.load({scope:w.hydrationCalls[0]}).then(()=>w.retryOutcome='ready',()=>w.retryOutcome='error');w.retryLoad=a.generatedLoad;});
  await expect.poll(()=>page.evaluate(()=>(window as any).pendingHydration.length)).toBe(2);
  await page.evaluate(outcome=>{const p=(window as any).pendingHydration[0];if(outcome==='reject')p.reject(Error('Synthetic abandoned failure'));else p.resolve();},outcome);
  await expect.poll(()=>page.evaluate(()=>(window as any).hydrationSettled)).toBe(1);
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,50)));
  expect(await appValue(page,'app.generatedLoad === window.retryLoad')).toBe(true);
  expect(await page.evaluate(()=>(window as any).retryOutcome)).toBe('pending');
  await page.evaluate(()=>{const w=window as any,a=w.ng.getComponent(document.querySelector('rift-root'));void a.contextGenerationApi.load({scope:w.hydrationCalls[0]}).catch(()=>{});});
  expect(await page.evaluate(()=>(window as any).hydrationCalls.length)).toBe(2);
  await page.evaluate(()=>{(window as any).pendingHydration[1].resolve();});
  await expect.poll(()=>appValue(page,'app.generatedState?.accepted?.id')).toBe('fixture-2');
  expect(await appValue(page,'app.currentGeneratedContext()')).toBe(null);
  expect(await appValue(page,'app.withWorkspaceContext("future prompt")')).not.toContain('SYNTHETIC SAVED');
  await expect.poll(()=>page.evaluate(()=>(window as any).retryOutcome)).toBe('ready');
  expect(await appValue(page,'app.generatedLoad')).toBe(null);expect(terminals.calls).toEqual([]);expect(terminals.submissions).toEqual([]);
  await appValue(page,'app.continueWithoutGeneratedContext()');
  await appValue(page,`app.repository.set({...app.repository(),comparisonId:'explicit-new-comparison'})`);
  await expect.poll(()=>page.evaluate(()=>(window as any).pendingHydration.length)).toBe(3);
  expect(await appValue(page,'app.generatedContextReady()')).toBe(false);
  await page.evaluate(()=>{(window as any).pendingHydration[2].resolve();});await expect.poll(()=>appValue(page,'app.currentGeneratedContext()?.id')).toBe('fixture-3');
  expect(terminals.calls).toEqual([]);expect(await page.evaluate(()=>(window as any).modelCalls)).toEqual([]);
 }finally{await terminals.cleanup();}
});

for(const mode of ['pending','failed','mismatch'] as const)test(`${mode} hydration blocks actual Review and legacy Agent without PTY/model submission; explicit recovery sends nothing`,async({page})=>{
 const terminals=await fixture(page,mode);try{
  const review=await startReview(page);const baseline=[...terminals.calls];
  await review.getByRole('button',{name:'Run review',exact:true}).click();await expect(review.getByText('Saved context is not ready. Nothing sent.',{exact:true})).toBeVisible();
  await appValue(page,"app.sendToAgent('claude',null,'review','synthetic request',[])");await appValue(page,"app.runReview('synthetic request','question')");
  expect(await page.evaluate(()=>(window as any).modelCalls)).toEqual([]);expect(terminals.calls).toEqual(baseline);
  await continueWithout(page);expect(await appValue(page,'app.generatedContextReady()')).toBe(true);expect(await appValue(page,'app.currentGeneratedContext()')).toBe(null);expect(terminals.calls).toEqual(baseline);
  if(mode==='pending'){await page.evaluate(()=>{const w=window as any;w.pendingHydration[0].resolve();});await expect.poll(()=>page.evaluate(()=>(window as any).hydrationSettled)).toBe(1);expect(await appValue(page,'app.generatedState')).toBe(null);expect(await appValue(page,'app.currentGeneratedContext()')).toBe(null);}
  expect(terminals.submissions).toEqual([]);await review.getByRole('button',{name:'Run review',exact:true}).click();await expect.poll(()=>terminals.submissions.length).toBe(1);expect(terminals.submissions[0]).not.toContain('SYNTHETIC SAVED');expect(terminals.calls).toEqual(baseline);
 }finally{await terminals.cleanup();}
});

test('A-B-A deferred load replies cannot install old acceptance; comparison/provider/Sources identity remains honest',async({page})=>{
 const terminals=await fixture(page);try{
  const initial=await appValue(page,'app.repository()');
  await appValue(page,`app.repository.set({...app.repository(),root:'/synthetic/B'})`);await expect.poll(()=>page.evaluate(()=>(window as any).hydrationCalls.length)).toBe(2);
  await appValue(page,`app.repository.set(${JSON.stringify(initial)})`);await expect.poll(()=>page.evaluate(()=>(window as any).hydrationCalls.length)).toBe(3);
  await page.evaluate(()=>{const w=window as any;w.pendingHydration[0].resolve();w.pendingHydration[1].resolve();});
  expect(await appValue(page,'app.currentGeneratedContext()')).toBe(null);expect(await appValue(page,'app.generatedContextReady()')).toBe(false);
  await page.evaluate(()=>{const w=window as any;w.pendingHydration[2].resolve();});await expect.poll(()=>appValue(page,'app.generatedContextReady()')).toBe(true);
  expect(await appValue(page,'app.currentGeneratedContext().id')).toBe('fixture-3');
  await page.getByRole('button',{name:'Project context',exact:true}).click();const panel=page.locator('rift-context-workspace');await panel.getByRole('tab',{name:/Sources/}).click();await panel.getByRole('tab',{name:'Briefing',exact:true}).click();
  expect(await appValue(page,'app.currentGeneratedContext().id')).toBe('fixture-3');expect(await page.evaluate(()=>(window as any).hydrationCalls.length)).toBe(3);expect(terminals.calls).toEqual([]);
  await appValue(page,`app.repository.set({...app.repository(),comparisonId:'other-comparison'})`);await expect.poll(()=>page.evaluate(()=>(window as any).hydrationCalls.length)).toBe(4);expect(await appValue(page,'app.currentGeneratedContext()')).toBe(null);expect(terminals.calls).toEqual([]);
 }finally{await terminals.cleanup();}
});

test('saved acceptance without inclusion never enters any App prompt path and never auto-starts PTYs',async({page})=>{
 const terminals=await fixture(page,'ready',false);try{await expect.poll(()=>appValue(page,'app.generatedContextReady()')).toBe(true);for(const expression of ['app.workspaceContextSection().join("\\n")','app.withWorkspaceContext("hello")','app.terminalReviewContext().projectContext'])expect(await appValue(page,expression)).not.toContain('SYNTHETIC SAVED');expect(terminals.calls).toEqual([]);}finally{await terminals.cleanup();}
});

test('all three providers retain full saved JSON in actual App Agent, Review and follow-up prompt paths',async({page})=>{
 const terminals=await fixture(page,'ready');try{
  await expect.poll(()=>appValue(page,'app.generatedContextReady()')).toBe(true);
  const accepted=await appValue(page,'JSON.stringify(app.currentGeneratedContext())');
  for(const provider of ['claude','codex','opencode']){
   await appValue(page,`app.sendToAgent('${provider}',null,'review','explicit Agent',[],undefined,undefined,'synthetic-followup')`);
   await appValue(page,`app.selectedAgent.set('${provider}')`);
   await appValue(page,`app.runReview('explicit Review','question','synthetic-review-followup')`);
  }
  const calls=await page.evaluate(()=>(window as any).modelCalls);expect(calls).toHaveLength(6);
  for(const call of calls){expect(call[4]).toContain(accepted);expect(call[6]).toMatch(/^synthetic-/);}
  expect(terminals.calls).toEqual([]);
 }finally{await terminals.cleanup();}
});

test('subtle header loading preserves both retained xterms and real PTY session IDs without input',async({page})=>{
 const terminals=await fixture(page);try{
  await startReview(page);const baseline=[...terminals.calls];
  await page.evaluate(()=>{const w=window as any;w.retainedHydration=[...w.__contextXterms.entries()];});
  const ids={terminal:terminals.services.terminal.read(null,0).state?.id,review:terminals.services.review.read(null,0).state?.id};
  expect(ids.terminal).toBeTruthy();expect(ids.review).toBeTruthy();
  await page.emulateMedia({reducedMotion:'reduce'});
  for(const theme of ['dark','light']){
   await page.setViewportSize({width:theme==='light'?1024:1440,height:900});
   await appValue(page,`(app.darkTheme.set(${theme==='dark'}),app.applyTheme())`);
   await expect(page.locator('.workspace [aria-label="Saved agent context readiness"]')).toHaveCount(0);
   const status=page.getByRole('button',{name:'Context status',exact:true});await expect(status).toBeVisible();
   expect(await status.evaluate(el=>{const b=el.getBoundingClientRect(),h=document.querySelector('.topbar')!.getBoundingClientRect();return b.top>=h.top&&b.bottom<=h.bottom&&b.right<=innerWidth&&el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));})).toBe(true);
   expect(await page.locator('.context-progress-mark').evaluate(el=>getComputedStyle(el).animationName)).toBe('none');
   expect(await appValue(page,'app.generatedContextReady()')).toBe(false);
   await page.screenshot({path:resolve(process.env.RIFT_HYDRATION_EVIDENCE_DIR??'test-results/hydration',`pending-${theme}.png`)});
  }
  await page.evaluate(()=>{const w=window as any;w.pendingHydration[0].resolve();});await expect.poll(()=>appValue(page,'app.generatedContextReady()')).toBe(true);
  expect(await page.evaluate(()=>{const w=window as any;return w.retainedHydration.length===2&&w.retainedHydration.every(([host,term]:any[])=>host.isConnected&&w.__contextXterms.get(host)===term);})).toBe(true);
  expect(terminals.services.terminal.read(null,0).state?.id).toBe(ids.terminal);expect(terminals.services.review.read(null,0).state?.id).toBe(ids.review);expect(terminals.calls).toEqual(baseline);expect(terminals.submissions).toEqual([]);expect(await page.evaluate(()=>(window as any).modelCalls)).toEqual([]);
 }finally{await terminals.cleanup();}
});

test('subtle header failure retries honestly and explicit opt-out fences late completion',async({page})=>{
 const terminals=await fixture(page,'failed');try{
  await page.setViewportSize({width:1024,height:900});await page.emulateMedia({reducedMotion:'reduce'});
  await expect.poll(()=>appValue(page,'app.generatedHydration().status')).toBe('error');
  await expect(page.locator('.workspace [aria-label="Saved agent context readiness"]')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Context status',exact:true})).toContainText('Check context');
  await expect(page.locator('.context-progress-mark')).toHaveCount(0);
  for(const theme of ['dark','light']){
   await appValue(page,`(app.darkTheme.set(${theme==='dark'}),app.applyTheme())`);
   const status=page.getByRole('button',{name:'Context status',exact:true});
   expect(await status.evaluate(el=>{const b=el.getBoundingClientRect(),h=document.querySelector('.topbar')!.getBoundingClientRect();return b.top>=h.top&&b.bottom<=h.bottom&&b.right<=innerWidth&&el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));})).toBe(true);
   await page.screenshot({path:resolve(process.env.RIFT_HYDRATION_EVIDENCE_DIR??'test-results/hydration',`failure-${theme}.png`)});
  }
  await appValue(page,'(app.darkTheme.set(true),app.applyTheme())');
  await openReadiness(page);
  await expect(page.getByText('Saved context could not be loaded',{exact:true})).toBeVisible();
  const recovery=page.getByRole('button',{name:'Continue without saved agent context',exact:true});
  expect(await recovery.evaluate(el=>{const b=el.getBoundingClientRect();return b.left>=0&&b.right<=innerWidth&&b.top>=0&&b.bottom<=innerHeight&&el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));})).toBe(true);
  await page.keyboard.press('Escape');await expect(recovery).not.toBeVisible();
  await openReadiness(page);
  await page.screenshot({path:resolve(process.env.RIFT_HYDRATION_EVIDENCE_DIR??'test-results/hydration','failure-details-dark.png')});
  await page.evaluate(()=>{(window as any).hydrationMode='pending';});
  await page.getByRole('button',{name:'Retry saved context',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>(window as any).pendingHydration.length)).toBe(1);
  expect(await appValue(page,'app.generatedContextReady()')).toBe(false);
  await page.evaluate(()=>{(window as any).pendingHydration[0].resolve();});
  await expect.poll(()=>appValue(page,'app.generatedContextReady()')).toBe(true);
  expect(await appValue(page,'app.withWorkspaceContext("request")')).toContain('SYNTHETIC SAVED');
  await appValue(page,`app.repository.set({...app.repository(),comparisonId:'synthetic-retry-scope'})`);
  await expect.poll(()=>page.evaluate(()=>(window as any).pendingHydration.length)).toBe(2);
  await continueWithout(page);
  await page.evaluate(()=>{(window as any).pendingHydration[1].reject(Error('Synthetic late failure'));});
  await expect.poll(()=>page.evaluate(()=>(window as any).hydrationSettled)).toBe(2);
  expect(await appValue(page,'app.generatedHydration().status')).toBe('local-only');
  expect(await appValue(page,'app.currentGeneratedContext()')).toBe(null);
  expect(await appValue(page,'app.withWorkspaceContext("request")')).not.toContain('SYNTHETIC SAVED');
  expect(terminals.calls).toEqual([]);expect(terminals.submissions).toEqual([]);expect(await page.evaluate(()=>(window as any).modelCalls)).toEqual([]);
 }finally{await terminals.cleanup();}
});

test('subtle header analysis progress covers preparation and generation without changing consent',async({page})=>{
 const terminals=await fixture(page,'ready');try{
  await page.getByRole('button',{name:'Project context',exact:true}).click();
  const panel=page.locator('rift-context-workspace'),semantic=panel.locator('rift-semantic-context');
  await expect(semantic.getByRole('button',{name:'Refresh agent context',exact:true})).toBeVisible();
  await page.evaluate(()=>{const w=window as any,s=w.ng.getComponent(document.querySelector('rift-semantic-context'));w.semanticCalls=[];s.apiValue.set({...s.apiValue(),prepare:async()=>{w.semanticCalls.push('prepare');return new Promise(resolve=>w.prepareAnalysis=resolve);},generate:async()=>{w.semanticCalls.push('generate');return new Promise((resolve,reject)=>w.rejectAnalysis=reject);}});});
  await semantic.getByRole('button',{name:'Refresh agent context',exact:true}).click();
  await semantic.getByRole('button',{name:'Review exact scope',exact:true}).click();
  const status=panel.getByRole('status',{name:'Context analysis progress',exact:true});
  await expect(status).toHaveText('Preparing scope');
  await expect(semantic.getByRole('button',{name:'Review exact scope',exact:true})).toBeDisabled();
  await page.evaluate(()=>{const w=window as any;w.prepareAnalysis({id:'synthetic-plan',label:'SYNTHETIC exact scope',provider:'claude',files:[],sources:[],backgroundBytes:0});});
  await expect(status).toHaveCount(0);
  const generate=semantic.getByRole('button',{name:'Generate preview',exact:true});await expect(generate).toBeDisabled();
  await semantic.getByRole('checkbox',{name:'Approve code and all provided context sharing',exact:true}).check();await generate.click();
  await expect(status).toHaveText('Analysing context');
  expect(await status.evaluate(el=>{const b=el.getBoundingClientRect(),h=el.parentElement!.getBoundingClientRect();return b.top>=h.top&&b.bottom<=h.bottom&&b.right<=innerWidth;})).toBe(true);
  await page.screenshot({path:resolve(process.env.RIFT_HYDRATION_EVIDENCE_DIR??'test-results/hydration','analysis-progress-dark.png')});
  await semantic.getByRole('button',{name:'Cancel analysis',exact:true}).click();
  await page.evaluate(()=>{(window as any).rejectAnalysis(Error('Synthetic late analysis error'));});
  await expect(status).toHaveCount(0);await expect(semantic.getByText('Synthetic late analysis error',{exact:true})).toHaveCount(0);
  expect(await page.evaluate(()=>(window as any).semanticCalls)).toEqual(['prepare','generate']);
  expect(terminals.calls).toEqual([]);expect(terminals.submissions).toEqual([]);
 }finally{await terminals.cleanup();}
});

test('absent generation API preserves manual/no-context legacy compatibility',async({page})=>{
 await contextFixture(page);const terminals=await nativeContextTerminals(page);try{expect(await appValue(page,'app.generatedContextReady()')).toBe(true);expect(await appValue(page,'app.withWorkspaceContext("hello")')).toBe('hello');expect(terminals.calls).toEqual([]);}finally{await terminals.cleanup();}
});
