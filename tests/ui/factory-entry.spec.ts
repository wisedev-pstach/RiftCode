import {test,expect} from '@playwright/test';
import {installEntryFixture} from '../fixtures/factory-entry';
import {reviewFixture} from '../fixtures/review-workspace';
import {reviewChatShim} from '../fixtures/review-chat-shim';

test('existing repository starts with feature context and generates an editable runnable plan',async({page})=>{
 await installEntryFixture(page);
 await page.addInitScript(()=>{
  const w=window as any;
  const calls:string[]=[];
  let state:any={
   workspaceId:'/fixture/repo',repositoryRoot:'/fixture/repo',
   draft:{title:'',requirements:'',architecture:'',diagram:'',tasks:[],commands:[]},draftRevision:0,
   approvedRevision:null,approval:null,runState:'idle',activeTaskId:null,message:'',tasks:[],reviews:[],artifacts:[],
   providers:[{provider:'codex',available:true,version:null,supported:false,reason:'Synthetic browser fixture'}]
  };
  const copy=()=>structuredClone(state);
  w.guidedFactory={calls,read:copy,activity:{},lockCleanup:(locked:boolean)=>{state={...state,cleanupUnconfirmed:locked};},block:()=>{
   const message='The provider needs a test tool. Update the task or install the tool.';
   state={...state,runState:'blocked',activeTaskId:null,message,tasks:state.tasks.map((task:any,index:number)=>index?task:{...task,status:'blocked',attempts:1,message})};
   w.guidedFactory.run=null;
  }};
  w.rift.factory={
   load:async()=>copy(),
   chooseContextFolder:async()=>({kind:'folder',id:'specs',label:'Project specs'}),
   planningProgress:async()=>w.guidedFactory.progress??null,
   runProgress:async()=>w.guidedFactory.run??null,
   taskActivity:async(taskId:string)=>structuredClone(w.guidedFactory.activity[taskId]??[]),
   saveDraft:async(draft:any)=>{calls.push('save');state={...state,draft,draftRevision:state.draftRevision+1,approval:null,approvedRevision:null,runState:'idle',tasks:[]};return copy();},
   generate:async(input:any)=>{
    calls.push(input.keepTasks?'complete':'plan');w.guidedFactory.generation=input;
    if(!input.keepTasks||w.guidedFactory.holdCompletion){
     w.guidedFactory.progress={stage:'checking-provider',lastOutputAt:null};
     const blocked=await new Promise<boolean>(resolve=>{w.guidedFactory.finish=resolve;});
     if(blocked){
      state={...state,runState:'blocked',message:'Open the backend repository to plan this feature.'};
      return copy();
     }
    }
    const makeTask=(id:string,title:string)=>({id,title,description:'Implement '+title,acceptanceCriteria:['The focused check passes'],dependencies:[],pathScope:['src/'],testCommandIds:['check']});
    const tasks=input.keepTasks?state.draft.tasks.map((task:any)=>({...makeTask(task.id,task.title),comment:task.comment})): [makeTask('csv','Add CSV export'),makeTask('docs','Update help text')];
    state={...state,runState:'idle',message:'',draftRevision:state.draftRevision+1,draft:{...state.draft,title:'Report export',architecture:'Extend the existing report.',tasks,
     commands:[{commandId:'check',executable:'/usr/bin/node',args:['--test','test/export.test.js'],cwdRelative:'.',timeoutMs:1000,stdoutBytes:4096,stderrBytes:4096,environmentKeys:[]}]}};
    return copy();
   },
   approveAndStart:async(approval:any)=>{
    calls.push('approveAndStart');w.guidedFactory.approval=approval;
    await new Promise<void>(resolve=>{w.guidedFactory.finishStart=resolve;});
    if(approval.createFeatureBranch)w.fixtureRepository.branch='feature/rift-report-export-012345abcdef';
    const tasks=state.draft.tasks.map(({id,title}:any)=>({id,title,status:'pending',attempts:0,message:'Approved, waiting to start.'}));
    state={...state,approval,approvedRevision:state.draftRevision,runState:'running',tasks};
    w.guidedFactory.run={runState:'running',activeTaskId:tasks[0].id,tasks,stage:'workspace-snapshot',startedAt:Date.now(),
     snapshot:{stage:'saving',completed:30,total:100}};
    return copy();
   },
   stop:async()=>{calls.push('stop');state={...state,runState:'stopped'};return copy();}
  };
 });
 await page.goto('/');
 await page.getByRole('button',{name:'Open Creation',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Plan a feature'})).toBeVisible();
 const creation=page.getByRole('region',{name:'Creation workspace'});
 await expect(creation.getByText('feature/terminal',{exact:true})).toBeVisible();
 await expect(page.getByRole('textbox',{name:'Project title',exact:true})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Add command',exact:true})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Generate plan',exact:true})).toBeDisabled();
 await page.getByRole('textbox',{name:'Feature context',exact:true}).fill('Add an export action to the existing report.');
 const link=page.getByRole('textbox',{name:'Context link'});
 await link.fill('file:///tmp/notes');
 await page.getByRole('button',{name:'Add link',exact:true}).click();
 await expect(page.getByRole('alert')).toContainText('HTTP or HTTPS');
 await link.fill('https://example.com/export');
 await link.press('Enter');
 await page.getByRole('button',{name:'Remove source https://example.com/export'}).click();
 await link.fill('https://example.com/requirements');
 await page.getByRole('button',{name:'Add link',exact:true}).click();
 await page.getByRole('button',{name:'Add folder',exact:true}).click();
 await expect(page.getByText('Project specs',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Generate plan',exact:true}).click();
 const brief=page.locator('.brief');
 const progress=brief.locator('.planning-status');
 await expect(page.getByRole('dialog')).toHaveCount(0);
 await expect(progress.getByRole('status')).toHaveText('Checking the planning provider');
 await expect(progress.getByLabel('Elapsed time')).toHaveText(/\d+:\d+/);
 await page.evaluate(()=>{(window as any).guidedFactory.progress={stage:'drafting',lastOutputAt:null};});
 await expect(progress.getByRole('status')).toHaveText('Waiting for Codex');
 await page.evaluate(()=>{(window as any).guidedFactory.progress.lastOutputAt=Date.now();});
 await expect(progress.getByText('Last activity just now')).toBeVisible();
 const generating=brief.getByRole('button',{name:'Generating plan…'});
 await expect(generating).toBeDisabled();
 await expect(generating).toHaveAttribute('aria-busy','true');
 expect(await generating.evaluate(button=>getComputedStyle(button,'::before').animationName)).toContain('planning-spin');
 await page.evaluate(()=>(window as any).guidedFactory.finish(true));
 await expect(brief.getByRole('alert')).toHaveText('Open the backend repository to plan this feature.');
 await expect(brief.getByRole('button',{name:'Generate plan',exact:true})).not.toHaveAttribute('aria-busy','true');
 await expect(page.getByRole('alert')).toHaveCount(1);
 await expect(progress).toHaveCount(0);
 await expect(page.getByRole('textbox',{name:'Feature context',exact:true})).toHaveValue('Add an export action to the existing report.');
 await page.getByRole('button',{name:'Generate plan',exact:true}).click();
 await expect(progress.getByRole('status')).toHaveText('Checking the planning provider');
 await page.evaluate(()=>(window as any).guidedFactory.finish());
 await expect(page.getByRole('heading',{name:'Implementation plan',exact:true})).toBeVisible();
 await expect(progress).toHaveCount(0);
 const generation=await page.evaluate(()=>(window as any).guidedFactory.generation);
 expect(generation.kind).toBe('feature');
 expect(generation.consents).not.toContain('workspace-write');
 const fillDetails=page.getByRole('button',{name:'Fill in missing task details',exact:true});
 await expect(fillDetails).toHaveCount(0);
 const csv=page.locator('.task-card').filter({hasText:'Add CSV export'});
 await csv.getByText('Edit task or add a comment').click();
 await csv.getByRole('textbox',{name:'Task comment',exact:true}).fill('Preserve the report filters.');
 await page.getByRole('button',{name:'Remove task Update help text',exact:true}).click();
 await page.getByRole('textbox',{name:'New task title',exact:true}).fill('Cover CSV escaping');
 await page.getByRole('button',{name:'Add task',exact:true}).click();
 await expect(page.getByText('Needs planning',{exact:true})).toBeVisible();
 const startImplementation=page.getByRole('button',{name:'Approve and start',exact:true});
 await expect(startImplementation).toBeDisabled();
 await page.evaluate(()=>{(window as any).guidedFactory.holdCompletion=true;});
 await fillDetails.click();
 const completion=page.locator('.plan-completion');
 await expect(completion.getByRole('status')).toHaveText('Checking the planning provider');
 await expect(page.getByRole('dialog')).toHaveCount(0);
 await page.evaluate(()=>(window as any).guidedFactory.finish());
 await expect(page.getByText('Needs planning',{exact:true})).toHaveCount(0);
 await expect(completion.getByRole('status')).toHaveCount(0);
 await expect(fillDetails).toHaveCount(0);
 await page.getByText('Review 1 proposed command',{exact:true}).click();
 await expect(page.getByText('/usr/bin/node --test test/export.test.js',{exact:true})).toBeVisible();
 await expect(page.getByRole('checkbox',{name:/I approve Codex editing/})).toHaveCount(0);
 expect(await page.evaluate(()=>(window as any).guidedFactory.calls)).toEqual(['save','plan','plan','save','complete']);
 await startImplementation.click();
 await expect(page.getByRole('button',{name:'Starting…',exact:true})).toHaveAttribute('aria-busy','true');
 await page.evaluate(()=>(window as any).guidedFactory.finishStart());
 await expect(page.getByText('Run state: running',{exact:true})).toBeVisible();
 const run=page.locator('.run');
 await expect(run.getByRole('status')).toHaveText('Saving the workspace snapshot');
 await expect(run.getByRole('progressbar',{name:'Workspace snapshot'})).toHaveAttribute('value','30');
 await expect(run.getByText('30 of 100 files')).toBeVisible();
 await expect(run.locator('.status-row.active')).toContainText('Add CSV export');
 await expect(run.getByText('0 of 2 tasks ready for review')).toBeVisible();
 await expect(page.getByRole('button',{name:'Start run',exact:true})).toHaveCount(0);
 const csvActivity=run.getByRole('button',{name:'Activity for Add CSV export'});
 await csvActivity.click();
 await expect(csvActivity).toHaveAttribute('aria-expanded','true');
 const feed=run.getByRole('region',{name:'Activity for Add CSV export'});
 await expect(feed.getByText('Waiting for agent activity…')).toBeVisible();
 await page.evaluate(()=>{
  const fixture=(window as any).guidedFactory;
  fixture.activity.csv=[
   {id:1,label:'Search files',detail:'“export” in src/report',result:'no matches',status:'done'},
   {id:2,label:'Edit files',detail:'src/export.ts',status:'running'}
  ];
 });
 await expect(feed.getByText('src/export.ts')).toBeVisible();
 await expect(feed.getByText('“export” in src/report')).toBeVisible();
 await expect(feed.getByText('no matches',{exact:true})).toBeVisible();
 await expect(feed.getByText('In progress')).toBeVisible();
 await page.evaluate(()=>{
  const fixture=(window as any).guidedFactory;
  fixture.activity.csv=[
   {id:1,label:'Search files',detail:'“export” in src/report',result:'no matches',status:'done'},
   {id:2,label:'Edit files',detail:'src/export.ts',status:'done'},
   {id:3,label:'Run verification check',detail:'check · node export.test.js',status:'running'}
  ];
  fixture.run={...fixture.run,stage:'verifying',snapshot:undefined,checks:{completed:1,total:2}};
 });
 await expect(run.getByRole('status')).toHaveText('Verifying the changes');
 await expect(run.getByText('1 of 2 checks finished')).toBeVisible();
 await expect(feed.getByRole('listitem').first()).toContainText('Run verification check');
 await expect(feed.getByText('check · node export.test.js')).toBeVisible();
 await run.getByRole('button',{name:'Activity for Cover CSV escaping'}).click();
 await expect(feed).toHaveCount(0);
 await expect(run.getByRole('region',{name:'Activity for Cover CSV escaping'})).toContainText('Waiting for the task to start.');
 await csvActivity.click();
 await expect(feed.getByText('src/export.ts')).toBeVisible();
 await expect(page.getByRole('dialog')).toHaveCount(0);
 expect(await page.evaluate(()=>(window as any).guidedFactory.approval.consents)).toContain('workspace-write');
 expect(await page.evaluate(()=>(window as any).guidedFactory.approval.createFeatureBranch)).toBe(true);
 await expect(creation.getByText('feature/rift-report-export-012345abcdef',{exact:true})).toBeVisible();
 expect(await page.evaluate(()=>(window as any).guidedFactory.calls.filter((name:string)=>name!=='load'))).toEqual(['save','plan','plan','save','complete','approveAndStart']);
 const plan=await page.evaluate(()=>(window as any).guidedFactory.read().draft);
 expect(plan.tasks.map((task:any)=>task.title)).toEqual(['Add CSV export','Cover CSV escaping']);
 expect(plan.tasks[0].comment).toBe('Preserve the report filters.');
 expect(plan.sources).toEqual([{kind:'link',url:'https://example.com/requirements'},{kind:'folder',id:'specs',label:'Project specs'}]);
 await page.evaluate(()=>{
  const fixture=(window as any).guidedFactory;
  const [csv,...rest]=fixture.run.tasks;
  fixture.run={...fixture.run,activeTaskId:rest[0].id,tasks:[
   {...csv,status:'readyforreview',completion:{summary:'Added CSV export and kept the report filters.',reworked:false}},...rest
  ]};
 });
 const summary=run.getByLabel('Implementation summary for Add CSV export');
 await expect(summary).toBeVisible();
 const summaryText=run.getByText('Added CSV export and kept the report filters.',{exact:true});
 await expect(summaryText).toBeHidden();
 await summary.click();
 await expect(summaryText).toBeVisible();
 await summary.click();
 await expect(summaryText).toBeHidden();
 await page.evaluate(()=>(window as any).guidedFactory.block());
 await expect(run.getByRole('alert')).toHaveText('The provider needs a test tool. Update the task or install the tool.');
 await expect(run.getByText('Waiting',{exact:true})).toBeVisible();
 const refresh=page.getByRole('button',{name:'Refresh factory state'});
 await page.evaluate(()=>(window as any).guidedFactory.lockCleanup(true));
 await refresh.click();
 await expect(run.getByText('Confirm the check and its child processes have exited before reopening Rift.')).toBeVisible();
 await expect(run.getByRole('button',{name:'Review and retry',exact:true})).toHaveCount(0);
 await page.evaluate(()=>(window as any).guidedFactory.lockCleanup(false));
 await refresh.click();
 await page.getByRole('button',{name:'Review and retry',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Implementation plan',exact:true})).toBeVisible();
 await expect(startImplementation).toBeEnabled();
 expect(await page.evaluate(()=>(window as any).guidedFactory.read().approval)).toBe(null);
});
test('arrival chooses Creation or Review without loading factory before explicit entry',async({page})=>{
 await installEntryFixture(page);await page.goto('/');
 await expect(page.getByRole('heading',{name:'Choose your workflow'})).toBeVisible();
 await expect(page.getByRole('heading',{name:'Creation',exact:true})).toBeVisible();
 await expect(page.getByRole('heading',{name:'Review',exact:true})).toBeVisible();
 expect(await page.evaluate(()=>(window as any).factoryCalls)).toEqual([]);
 await expect(page.locator('rift-factory-workbench')).toHaveCount(0);
 await page.getByRole('button',{name:'Open Creation',exact:true}).click();
 await expect(page.locator('rift-factory-workbench')).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>(window as any).factoryCalls.length)).toBeGreaterThan(0);
});

test('Creation drafts context through Agent chat and attaches the Markdown to an empty brief',async({page})=>{
 await installEntryFixture(page);
 await page.addInitScript(()=>{
  const w=window as any;
  const factory=w.rift.factory;
  let attached:any=null,revision=0;
  let chat:any={revision:0,provider:null,status:'idle',items:[],startedAt:null,cwd:w.fixtureRepository.root};
  w.featureContextRequests=[];
  w.rift.factory={
   ...factory,load:async()=>({...await factory.load(),...(attached?{draft:attached,draftRevision:revision}:{}) ,
    providers:[{provider:'codex',available:true,supported:true,version:'0.177.4',reason:'Fixture'}]}),
   contextChat:{
    read:async(last:number)=>last===chat.revision?null:chat,
    send:async(input:any)=>{
     w.featureContextRequests.push(input);
     const id=chat.items.length, user={id:id+1,kind:'user',text:input.text};
     const response=input.text==='Try again'?{id:id+3,kind:'notice',tone:'error',text:'The provider could not complete the message.'}:
      {id:id+3,kind:'assistant',text:id?'# CSV export\nExport the filtered report.':'Should the export keep the current filters?'};
     chat={...chat,provider:input.provider,revision:chat.revision+1,items:[...chat.items,user,
      {id:id+2,kind:'tool',name:'Run',detail:'git status',status:'done'},response]};
    }
   },
   saveContextDocument:async(input:any)=>{
    w.featureContextRequests.push(input);
    revision=input.draftRevision+1;
    attached={...input.draft,sources:[{kind:'markdown',label:'Feature context.md',id:'saved-context'}]};
    return w.rift.factory.load();
   }
  };
 });
 await page.goto('/');
 await page.getByRole('button',{name:'Open Creation',exact:true}).click();
 await page.getByRole('button',{name:'Draft with Agent'}).click();
 const chat=page.getByRole('region',{name:'Feature context chat'});
 const message=chat.getByRole('textbox',{name:'Message the agent'});
 await expect(page.getByRole('dialog')).toHaveCount(0);
 await message.fill('I want to add CSV export.');
 await chat.getByRole('button',{name:'Send message'}).click();
 await expect(chat.getByText('Should the export keep the current filters?')).toBeVisible();
 await message.fill('Try again');
 await chat.getByRole('button',{name:'Send message'}).click();
 await expect(chat.getByRole('alert')).toHaveText('The provider could not complete the message.');
 await expect(chat.locator('.rc-thread').getByRole('alert')).toHaveCount(0);
 await expect(chat.getByRole('button',{name:'Use as context'})).toHaveCount(0);
 await message.fill('Yes, preserve them and draft the brief.');
 await chat.getByRole('button',{name:'Send message'}).click();
 await expect(chat.getByRole('heading',{name:'CSV export'})).toBeVisible();
 await expect(chat.locator('.rc-tools')).toHaveCount(0);
 await expect(chat.getByRole('alert')).toHaveCount(0);
 const attach=chat.getByRole('button',{name:'Use as context'});
 await expect(attach).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
 await attach.click();
 await expect(page.getByText('Feature context.md',{exact:true})).toBeVisible();
 await expect(page.getByRole('textbox',{name:'Feature context',exact:true})).toHaveValue('');
 await expect(page.getByRole('button',{name:'Generate plan',exact:true})).toBeEnabled();
 const requests=await page.evaluate(()=>(window as any).featureContextRequests);
 expect(requests[0]).toEqual({provider:'codex',text:'I want to add CSV export.'});
 expect(requests[3]).toMatchObject({draftRevision:1,markdown:'# CSV export\nExport the filtered report.'});
});

test('Creation asks before discarding worktree changes and refreshes the branch after checkout',async({page})=>{
 await installEntryFixture(page);
 await page.addInitScript(()=>{
  const w=window as any;
  const requests:unknown[]=[];
  w.creationGitRequests=requests;
  const state={scope:{repositoryToken:'repo',comparisonToken:'comparison'},stateToken:'reviewed',
   branch:'feature/terminal',branches:[{id:'base',name:'master',current:false}],changes:[{path:'local.txt',untracked:true}]};
  w.rift.chooseRepository=async()=>{
   w.fixtureRepository={...w.fixtureRepository,root:'/fixture/next',name:'next',branch:'feature/next'};
   return w.fixtureRepository;
  };
  w.rift.gitWorkspace={
   load:async()=>({ok:true,value:{...state,branch:w.fixtureRepository.branch}}),
   execute:async(input:unknown)=>{
    requests.push(input);
    w.fixtureRepository.branch='master';
    return {ok:true,value:{state:{...state,branch:'master'}}};
   }
  };
 });
 await page.goto('/');
 const entry=page.getByRole('button',{name:'Open Creation',exact:true});
 await entry.click();
 await expect(page.getByText('This will permanently discard staged and unstaged changes and remove untracked files. Ignored files are kept.')).toBeVisible();
 expect(await page.evaluate(()=>(window as any).creationGitRequests)).toEqual([]);
 expect(await page.evaluate(()=>(window as any).factoryCalls)).toEqual([]);
 await page.getByRole('button',{name:'Continue on current checkout'}).click();
 await expect(page.locator('rift-factory-workbench').getByText('feature/terminal',{exact:true})).toBeVisible();
 expect(await page.evaluate(()=>(window as any).creationGitRequests)).toEqual([]);
 await page.getByRole('button',{name:'Workspace',exact:true}).click();
 await entry.click();
 await page.getByRole('button',{name:'Discard changes and switch to master'}).click();
 await expect(page.locator('rift-factory-workbench').getByText('master',{exact:true})).toBeVisible();
 const requests=await page.evaluate(()=>(window as any).creationGitRequests);
 expect(requests).toEqual([{requestId:expect.any(String),scope:{repositoryToken:'repo',comparisonToken:'comparison'},
  stateToken:'reviewed',action:{kind:'creation-checkout-master',discardChanges:true}}]);
 await page.getByRole('button',{name:'terminal-fixture',exact:true}).click();
 await expect(page.locator('.creation-checkout').getByText('feature/next',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Discard changes and switch to master'})).toBeVisible();
 expect(await page.evaluate(()=>(window as any).creationGitRequests.length)).toBe(1);
});

test('factory exit retains the Agent PTY, Review chat, and both workspaces’ drafts',async({page})=>{
 const fixture=await reviewFixture();
 try {
  await installEntryFixture(page);
  await reviewChatShim(page);
  await page.exposeFunction('entryStart',(...args:any[])=>fixture.start(args[0],args[1],args[2],args[3],args[4],args[5]));
  await page.exposeFunction('entryRead',(id:string|null,cursor:number,slot:'terminal'|'review'='terminal')=>fixture.workspace.slot(slot).read(id,cursor));
  await page.exposeFunction('entryStop',(slot:'terminal'|'review'='terminal')=>fixture.workspace.slot(slot).reset());
  await page.exposeFunction('entryResize',(id:string,cols:number,rows:number,slot:'terminal'|'review'='terminal')=>fixture.workspace.slot(slot).resize(id,cols,rows));
  await page.addInitScript(()=>{const w=window as any;w.rift.terminalStart=w.entryStart;w.rift.terminalRead=w.entryRead;w.rift.terminalStop=w.entryStop;w.rift.terminalResize=w.entryResize;});
  await page.goto('/');await page.getByRole('button',{name:'Open Review',exact:true}).click();
  const agent=page.locator('rift-ai-terminal');
  await agent.getByRole('button',{name:'Start session',exact:true}).click();
  await expect(agent.locator('.terminal-surface')).toContainText('ACTUAL LOCAL PTY FIXTURE PID=');
  const agentNode=await agent.elementHandle(),agentXterm=await agent.locator('.xterm').elementHandle();
  await page.getByRole('button',{name:'Open code review',exact:true}).click();
  const review=page.locator('rift-review-chat');
  await review.getByRole('button',{name:'Run review',exact:true}).click();
  await expect(review.locator('.rc-answer')).toHaveText('Fixture review reply.');
  await review.getByRole('button',{name:'Edit review brief',exact:true}).click();
  await review.getByRole('textbox',{name:'Review instructions'}).fill('Retain the unsent review brief');
  const reviewNode=await review.elementHandle();
  const before=fixture.starts.slice();
  const sessionId=fixture.workspace.slot('terminal').read(null,0).state?.id;
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  await expect(page.locator('.retained-review')).toHaveAttribute('inert','');
  await expect(page.getByRole('button',{name:'Stop session',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Open Creation',exact:true}).click();
  await page.getByRole('textbox',{name:'Feature title',exact:true}).fill('Keep this local draft');
  const factory=await page.locator('rift-factory-workbench').elementHandle();
  await page.getByRole('button',{name:'Review mode',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Review instructions'})).toHaveValue('Retain the unsent review brief');
  expect(await page.evaluate(el=>el===document.querySelector('rift-ai-terminal'),agentNode)).toBe(true);
  expect(await page.evaluate(el=>el===document.querySelector('rift-ai-terminal .xterm'),agentXterm)).toBe(true);
  expect(await page.evaluate(el=>el===document.querySelector('rift-review-chat'),reviewNode)).toBe(true);
  await expect(review.locator('.rc-answer')).toHaveText('Fixture review reply.');
  expect(await page.evaluate(()=>(window as any).reviewChatSends.length)).toBe(1);
  await page.getByRole('button',{name:'Workflows',exact:true}).click();await page.getByRole('button',{name:'Open Creation',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Feature title',exact:true})).toHaveValue('Keep this local draft');
  expect(await page.evaluate(el=>el===document.querySelector('rift-factory-workbench'),factory)).toBe(true);
  await page.getByRole('button',{name:'Workspace',exact:true}).click();await expect(page.getByRole('heading',{name:'Choose your workflow'})).toBeVisible();
  expect(fixture.starts).toEqual(before);expect(fixture.starts).toHaveLength(1);
  expect(await fixture.bytes()).toHaveLength(0);expect(await fixture.requests()).toEqual([]);
  const {state}=await fixture.workspace.slot('terminal').read(null,0);
  expect(state?.id).toBe(sessionId);
  expect(state?.status).toBe('running');
 } finally {await fixture.cleanup();}
});

test('repository change resets Creation draft without replacing its component',async({page})=>{
 await installEntryFixture(page);await page.goto('/');await page.getByRole('button',{name:'Open Creation',exact:true}).click();
 await page.getByRole('textbox',{name:'Feature title',exact:true}).fill('Old repository only');
 const factory=await page.locator('rift-factory-workbench').elementHandle();
 await page.getByRole('button',{name:'terminal-fixture',exact:true}).click();
 await expect(page.getByRole('button',{name:'replacement',exact:true})).toBeVisible();
 await expect(page.getByRole('textbox',{name:'Feature title',exact:true})).toHaveValue('');
 expect(await page.evaluate(el=>el===document.querySelector('rift-factory-workbench'),factory)).toBe(true);
});

test('running Creation remains available from Home and Review and mode switches never stop it',async({page})=>{
 await installEntryFixture(page);await page.addInitScript(()=>(window as any).factoryRunning=true);await page.goto('/');
 await page.getByRole('button',{name:'Open Creation',exact:true}).click();await expect(page.getByText('Run state: running',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Review mode',exact:true}).click();await expect(page.getByRole('button',{name:'Open running Creation',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Workflows',exact:true}).click();await page.getByRole('button',{name:'Open running Creation',exact:true}).click();
 await expect(page.locator('rift-factory-workbench')).toBeVisible();expect(await page.evaluate(()=>(window as any).factoryCalls.filter((c:string)=>c==='stop'))).toEqual([]);
});

for(const width of [940,1024,1440])for(const theme of ['dark','light'])test(`actual App entry ${theme} ${width}: drag-safe accessible controls and screenshots`,async({page},testInfo)=>{
 await installEntryFixture(page);await page.setViewportSize({width,height:900});await page.addInitScript(theme=>localStorage.setItem('rift:theme',theme),theme);await page.goto('/');
 await expect(page.getByRole('heading',{name:'Choose your workflow'})).toBeVisible();
 for(const name of ['Open Creation','Open Review','Workflows','terminal-fixture',theme==='dark'?'Use light theme':'Use dark theme']){
  const button=page.getByRole('button',{name,exact:true});await expect(button).toBeVisible();
  const bounds=await button.boundingBox();expect(bounds!.x).toBeGreaterThanOrEqual(0);expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(width);
  expect(await button.evaluate(el=>getComputedStyle(el).getPropertyValue('-webkit-app-region'))).toBe('no-drag');
 }
 expect(await page.locator('.topbar').evaluate(el=>getComputedStyle(el).paddingLeft)).toBe('82px');
 await page.screenshot({path:testInfo.outputPath(`${theme}-${width}-home.png`)});
 await page.getByRole('button',{name:'Open Creation',exact:true}).click();await expect(page.getByRole('textbox',{name:'Feature title',exact:true})).toBeVisible();
 await page.screenshot({path:testInfo.outputPath(`${theme}-${width}-creation.png`)});
 await page.getByRole('button',{name:'Review mode',exact:true}).click();await expect(page.locator('.review-rail small')).toHaveText(['Comments','Agent','Review']);
 await expect(page.locator('.review-rail small').first()).toHaveCSS('writing-mode','vertical-rl');
 await page.screenshot({path:testInfo.outputPath(`${theme}-${width}-review.png`)});
});
test('notes, source selection and docked Agent retain Enter-free routing across workflows',async({page})=>{
 await installEntryFixture(page);await page.goto('/');await page.getByRole('button',{name:'Open Review',exact:true}).click();
 const agent=page.locator('rift-ai-terminal');await agent.getByRole('button',{name:'Back to code',exact:true}).click();
 await page.locator('.diff-row.addition').first().click({button:'right'});await page.getByRole('menuitem',{name:'Add comment'}).click();
 await page.getByRole('textbox',{name:'Comment',exact:true}).fill('Preserved workflow note');await page.getByRole('button',{name:'Add comment',exact:true}).click();
 await page.getByRole('checkbox',{name:'Select comment',exact:true}).check();await page.getByRole('button',{name:'Agent',exact:true}).click();
 await agent.getByRole('button',{name:'Start session',exact:true}).click();await agent.getByRole('button',{name:'Dock to bottom',exact:true}).click();
 const node=await agent.locator('.xterm').elementHandle();
 await page.getByRole('button',{name:'Workflows',exact:true}).click();await page.getByRole('button',{name:'Open Creation',exact:true}).click();await page.getByRole('button',{name:'Review mode',exact:true}).click();
 await expect(page.locator('.workspace')).toHaveClass(/terminal-docked/);expect(await page.evaluate(el=>el===document.querySelector('rift-ai-terminal .xterm'),node)).toBe(true);
 await expect(page.getByRole('checkbox',{name:'Select comment',exact:true})).toBeChecked();
 await page.getByRole('button',{name:'Insert 1 in Agent',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>(window as any).fixtureCalls.filter((c:any)=>c.input).length)).toBe(1);
 await page.locator('.diff-row.addition').first().click({button:'right'});await page.getByRole('menuitem',{name:'Insert selection in Agent'}).click();
 await expect.poll(()=>page.evaluate(()=>(window as any).fixtureCalls.filter((c:any)=>c.input).length)).toBe(2);
 const writes=await page.evaluate(()=>(window as any).fixtureCalls.filter((c:any)=>c.input));
 expect(writes[0].input).toContain('Preserved workflow note');expect(writes[1].input).toContain('Selected diff:');
 expect(writes.every((w:any)=>w.paste&&!w.input.includes('\r'))).toBe(true);
 expect(await page.evaluate(()=>(window as any).fixtureCalls.filter((c:any)=>c.start||c.stop||c.reviewSubmit))).toEqual([{start:'claude',mode:'edit'}]);
});

test('Request changes starts a Creation rework run with the active comments',async({page})=>{
 await installEntryFixture(page);
 await page.addInitScript(()=>{
  const w=window as any;
  const {load}=w.rift.factory;
  const canonicalRoot=w.fixtureRepository.root;
  const scope={canonicalRoot,workspaceId:canonicalRoot};
  const summary={id:'revision-fixture',title:'Add feature export',files:1,checksPassed:true,decision:'unreviewed',implementationSummary:'Added the feature export.',branch:'feature/rift-export-012345abcdef'};
  const change={path:'src/implementation.ts',status:'modified',binary:false,patchArtifactId:'patch-fixture'};
  const patch={record:{id:change.patchArtifactId,kind:'patch',scope},content:'@@ -1 +1 @@\n-const exportEnabled = false;\n+const exportEnabled = true;\n'};
  const calls:{revisionId:string;decision:string;comment:string;startRework?:true}[]=[];
  w.creationReviewFixture={calls,artifactReads:0};
  let runState='completed',reworked=false;
  w.creationReviewFixture.finishRework=()=>{runState='completed';reworked=true;};
  const state=async()=>({...await load(),runState,reviews:[{...summary}],tasks:[
   {id:'export',title:summary.title,status:runState==='running'?'implementing':'readyforreview',message:'Working on review comments',attempts:1,
    ...(reworked?{completion:{summary:'Applied report filters to the export.',reworked:true}}:{})}
  ]});
  w.rift.factory={
   ...w.rift.factory,
   load:state,
   readRevision:async()=>{
    await new Promise<void>(resolve=>{w.creationReviewFixture.finish=resolve;});
    return {summary:{...summary},revision:{id:summary.id,scope,artifactIds:[]},changes:[change],receipts:[],artifacts:[patch.record],patches:[patch],fileStats:[{path:change.path,additions:1,deletions:1}]};
   },
   readArtifact:async()=>{w.creationReviewFixture.artifactReads++;return patch;},
   review:async(input:(typeof calls)[number])=>{
    calls.push(input);
    await new Promise<void>(resolve=>{w.creationReviewFixture.finishRequest=resolve;});
    summary.decision=input.decision;
    if(input.startRework)runState='running';
    return state();
   }
  };
 });
 await page.goto('/');
 await page.getByRole('button',{name:'Open Review',exact:true}).click();
 const branch=page.getByRole('button',{name:'Select target comparison branch',exact:true});
 const review=page.getByRole('region',{name:'Creation revision',exact:true});
 const workspace=page.locator('.workspace');
 const workspaceNode=await workspace.elementHandle();
 const addComment=async(comment:string)=>{
  await workspace.locator('.diff-row.addition').first().click({button:'right'});
  await page.getByRole('menuitem',{name:'Add comment'}).click();
  await page.getByRole('textbox',{name:'Comment',exact:true}).fill(comment);
  await page.getByRole('button',{name:'Add comment',exact:true}).click();
 };
 await expect(branch).toBeVisible();
 await expect(review).toHaveCount(0);
 const back=page.locator('rift-ai-terminal').getByRole('button',{name:'Back to code',exact:true});
 if(await back.isVisible())await back.click();
 await addComment('Keep this in the ordinary comparison.');
 await page.getByRole('button',{name:'Workflows',exact:true}).click();
 await page.getByRole('button',{name:'Open Creation',exact:true}).click();
 await page.getByRole('button',{name:'Review queue',exact:true}).click();
 const queued=page.getByRole('button',{name:/Add feature export/});
 await queued.click();
 await expect(page.getByText('Opening saved revision…',{exact:true})).toBeVisible();
 await page.evaluate(()=>(window as any).creationReviewFixture.finish());
 await expect(review.getByText('From Creation',{exact:true})).toBeVisible();
 await expect(review.getByLabel('Feature branch')).toHaveText('feature/rift-export-012345abcdef');
 await expect(workspace.locator('.file-row.selected')).toContainText('implementation.ts');
 await expect(workspace.locator('.diff-row.addition')).toHaveText(/const exportEnabled = true;/);
 const originalSummary=workspace.getByText('Added the feature export.',{exact:true});
 await expect(originalSummary).toBeHidden();
 await workspace.getByText('Implementation summary',{exact:true}).click();
 await expect(originalSummary).toBeVisible();
 await workspace.getByText('Implementation summary',{exact:true}).click();
 expect(await page.evaluate(el=>el===document.querySelector('.workspace'),workspaceNode)).toBe(true);
 expect(await page.evaluate(()=>(window as any).creationReviewFixture.artifactReads)).toBe(0);
 await expect(branch).toBeHidden();
 await expect(workspace.getByText('Keep this in the ordinary comparison.',{exact:true})).toHaveCount(0);
 await expect(page.getByRole('textbox',{name:'Review feedback'})).toHaveCount(0);
 await addComment('Use the report filters.');
 await addComment('This one is already resolved.');
 await workspace.locator('.review-note').filter({hasText:'This one is already resolved.'}).getByRole('button',{name:'Mark comment done'}).click();
 await expect(workspace.getByRole('button',{name:'Open comment: Use the report filters.'})).toBeVisible();
 await review.getByRole('button',{name:'Review queue',exact:true}).click();
 await expect(queued).toBeVisible();
 await expect(page.getByRole('button',{name:'Request changes',exact:true})).toHaveCount(0);
 await queued.click();
 await expect(page.getByText('Opening saved revision…',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Review mode',exact:true}).click();
 await page.evaluate(()=>(window as any).creationReviewFixture.finish());
 await expect(branch).toBeVisible();
 await expect(workspace.getByText('Keep this in the ordinary comparison.',{exact:true})).toBeVisible();
 await expect(workspace.getByText('Use the report filters.',{exact:true})).toHaveCount(0);
 await expect(review).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Approve',exact:true})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Request changes',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Workflows',exact:true}).click();
 await page.getByRole('button',{name:'Open Creation',exact:true}).click();
 await queued.click();
 await expect(page.getByText('Opening saved revision…',{exact:true})).toBeVisible();
 await page.evaluate(()=>(window as any).creationReviewFixture.finish());
 await expect(workspace.getByText('Use the report filters.',{exact:true})).toBeVisible();
 const request=review.getByRole('button',{name:'Request changes',exact:true});
 await request.click();
 await expect(review.getByRole('status')).toHaveText('Starting rework…');
 await expect(request).toBeDisabled();
 const decisions=await page.evaluate(()=>(window as any).creationReviewFixture.calls);
 expect(decisions).toEqual([{revisionId:'revision-fixture',decision:'changesrequested',comment:'src/implementation.ts:1\nUse the report filters.',startRework:true}]);
 await page.evaluate(()=>(window as any).creationReviewFixture.finishRequest());
 await expect(page.getByRole('heading',{name:'Run',exact:true})).toBeVisible();
 await expect(page.getByText('Run state: running',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Stop run',exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Start run',exact:true})).toHaveCount(0);
 await page.evaluate(()=>(window as any).creationReviewFixture.finishRework());
 const reworkSummary=page.getByLabel('Rework summary for Add feature export');
 await expect(reworkSummary).toBeVisible();
 const reworkText=page.getByText('Applied report filters to the export.',{exact:true});
 await expect(reworkText).toBeHidden();
 await reworkSummary.click();
 await expect(reworkText).toBeVisible();
});

test('legacy bridge without factory goes straight to retained Review',async({page})=>{
 await installEntryFixture(page,false);await page.goto('/');
 await expect(page.locator('.workspace')).toBeVisible();
 await expect(page.getByRole('button',{name:'Workflows',exact:true})).toHaveCount(0);
 await expect(page.locator('rift-factory-workbench')).toHaveCount(0);
});
