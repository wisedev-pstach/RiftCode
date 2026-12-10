import {claudeActivityHelp} from '../fixtures/claude-activity-help';
import {test,expect} from '@playwright/test';
import {contextFixture} from '../fixtures/context-workspace';
import {TerminalService} from '../../src/main/terminal-service';
import {prepareActivityLaunch} from '../../src/main/terminal-activity';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {readFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {parse} from 'smol-toml';
import {createHash} from 'node:crypto';
const evidence=process.env.RIFT_TAB_ACTIVITY_EVIDENCE_DIR??'test-results/tab-activity';
const claudeVersion=process.env.RIFT_ACTIVITY_CLAUDE_VERSION??'2.1.337';
// Run the test runner itself with real Electron in Node mode: no arbitrary
// Electron executable is supplied to the production runtime selector.
const electronRuntime=process.env.RIFT_ACTIVITY_ELECTRON_RUNTIME==='1';
for(const provider of ['claude','codex','opencode'] as const)test(`native callback polling actual App ${provider}`,async({page})=>{
 const root=await mkdtemp(join(tmpdir(),'rift-activity-browser-')),fixture=join(root,'consumer.cjs');
 let serial=0,policyDenied=false;const directories:string[]=[];const calls:{kind:string;data?:string}[]=[];const errors:string[]=[];
 page.on('pageerror',e=>errors.push(e.message));
 // No provider runs. The real PTY child consumes the unchanged generated callback commands.
 await writeFile(fixture,`const fs=require('node:fs'),cp=require('node:child_process');
 const config=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));let turn=1;
 function emit(event,extra={}){const h=config[event];if(!h||config.policyDenied)return;const r=cp.spawnSync(h.command,h.args,{input:JSON.stringify({cwd:process.cwd(),session_id:'11111111-1111-1111-1111-111111111111',hook_event_name:event,source:'startup',turn_id:'turn-'+turn,stop_hook_active:true,prompt:'DISCARD',...extra})});if(r.status!==0||r.stdout.length||r.stderr.length)process.exit(9);}
 process.stdin.setRawMode(true);process.stdin.on('data',d=>console.log('INPUT='+d.toString('hex')));
 process.on('SIGUSR1',()=>{emit('UserPromptSubmit');console.log('REQUEST='+turn);});
 process.on('SIGURG',()=>{emit('MessageDisplay',{message_id:'display-'+turn,index:0,final:false,delta:'discarded fixture response'});console.log('DISPLAY='+turn);});
 process.on('SIGUSR2',()=>{emit('Stop');console.log('STOP='+turn);turn++;});
 process.on('SIGHUP',()=>process.exit(7));
 emit('SessionStart');console.log('READY PID='+process.pid);process.stdout.write('\\x1b[?2004h');`);
 const services=Object.fromEntries(['terminal','review'].map(slot=>[slot,new TerminalService(async()=>electronRuntime?'/usr/bin/env':process.execPath,async()=>[],async(p,m,id,command,cwd,binding)=>{
  const callbacks=join(root,'callbacks-'+(++serial)+'.json');
  const args=electronRuntime?[...(process.env.LD_LIBRARY_PATH?['LD_LIBRARY_PATH='+process.env.LD_LIBRARY_PATH]:[]),'ELECTRON_RUN_AS_NODE=1',process.execPath,fixture,callbacks]:[fixture,callbacks];
  const launch=await prepareActivityLaunch({help:claudeActivityHelp,provider:p,version:p==='claude'?claudeVersion:p==='codex'?'0.175.0':'2.5.0',command,args,root:cwd,binding,...(electronRuntime?{}:{runtime:process.execPath})});
  if(electronRuntime&&p==='claude'){const settings=JSON.parse(readFileSync(launch.args.at(-1)!,'utf8'));expect(settings.hooks.SessionStart[0].hooks[0].command).toBe('/usr/bin/env');expect(settings.hooks.SessionStart[0].hooks[0].args).toContain(process.execPath);}
  const hooks:any={};if(launch.activity){directories.push(launch.directory!);if(p==='claude'){const c=JSON.parse(readFileSync(launch.args.at(-1)!,'utf8'));for(const [e,v] of Object.entries(c.hooks))hooks[e]=(v as any)[0].hooks[0];}else for(const arg of launch.args.filter(a=>a.startsWith('hooks.'))){const c=parse(arg) as any;const e=Object.keys(c.hooks)[0];hooks[e]={command:'/bin/sh',args:['-c',c.hooks[e][0].hooks[0].command]};}}
  await writeFile(callbacks,JSON.stringify({...hooks,policyDenied}));return launch;
 })])) as Record<string,TerminalService>;
 await contextFixture(page);
 const svc=(slot='terminal')=>services[slot];
 await page.exposeFunction('activityStart',async(p:any,m:any,c:number,r:number,id:any,slot='terminal')=>{calls.push({kind:'start'});return svc(slot).start(root,p,m,c,r,id);});
 await page.exposeFunction('activityRead',(id:string|null,cursor:number,slot='terminal')=>svc(slot).read(id,cursor));
 await page.exposeFunction('activityResize',(id:string,c:number,r:number,slot='terminal')=>svc(slot).resize(id,c,r));
 await page.exposeFunction('activityInput',(id:string,data:string,paste:boolean,slot='terminal')=>{calls.push({kind:'input',data});svc(slot).input(id,data,paste);});
 await page.exposeFunction('activityStop',(slot='terminal')=>{calls.push({kind:'stop'});svc(slot).reset();});
 await page.addInitScript(({root})=>{const w=window as any;w.contextRepository.root=root;Object.assign(w.rift,{terminalStart:w.activityStart,terminalRead:w.activityRead,terminalResize:w.activityResize,terminalInput:w.activityInput,terminalStop:w.activityStop,terminalSessions:async()=>[]});document.addEventListener('DOMContentLoaded',()=>{const el=document.createElement('div');el.textContent='Harmless real PTY + official callback contract fixture; no provider/model';el.style.cssText='position:fixed;bottom:0;z-index:9999;color:white;background:#123;font:10px monospace';document.body.append(el);});},{root});
 await page.reload();
 try{
  for(const [host,button] of [['rift-ai-terminal','Agent'],['rift-review-terminal','Open code review']] as const){
   await page.getByRole('button',{name:button,exact:true}).click();await expect(page.locator(host)).toBeAttached();
   if(host==='rift-review-terminal')await page.locator(host).locator('summary').filter({hasText:'Session settings'}).click();
   await page.locator(host).getByRole('combobox',{name:host==='rift-ai-terminal'?'Agent provider':'Review provider',exact:true}).selectOption(provider);
   await page.locator(host).getByRole('button',{name:host==='rift-ai-terminal'?'Start session':'Start review session',exact:false}).click();
   await expect.poll(()=>services[host==='rift-ai-terminal'?'terminal':'review'].read(null,0).state?.status).toBe('running');
  }
  await page.getByRole('button',{name:'Agent',exact:true}).click();
  const rail=page.locator('.review-mode-rail rift-tab-activity'),agent=page.locator('.conversation-rail rift-tab-activity');
  await expect(rail).toHaveAttribute('data-status','session-active');
  await expect.poll(()=>services.review.read(null,0).data).toContain('READY PID=');
  if(provider!=='opencode')await expect(rail.getByRole('status')).toContainText('Provider callback received');
  const state=services.review.read(null,0).state!,pid=Number(/READY PID=(\d+)/.exec(services.review.read(null,0).data)![1]);
  const retained=await page.evaluate(()=>{const w=window as any;w.activityRetainedHosts=[document.querySelector('rift-ai-terminal'),document.querySelector('rift-review-terminal')];w.activityRetainedXterms=Array.from(document.querySelectorAll('.xterm'));return w.activityRetainedXterms.length;});expect(retained).toBe(2);
  const count=calls.length;process.kill(pid,'SIGUSR1');
  if(provider!=='opencode'){
   await expect(rail).toHaveAttribute('data-status','starting');await expect(agent).toHaveAttribute('data-status','session-active');
   const trail=rail.locator('.activity-trail');expect(await trail.evaluate(el=>getComputedStyle(el).animationName)).toBe('none');
   await page.screenshot({path:evidence+'/native-policy-pending-'+provider+'.png'});
   if(provider==='claude'){
    process.kill(pid,'SIGURG');await expect(rail).toHaveAttribute('data-status','working');await expect(rail.getByRole('status')).toContainText('Responding — assistant text streaming');
    const pixelsBefore=await rail.screenshot();await page.waitForTimeout(300);const pixelsAfter=await rail.screenshot();expect(pixelsBefore.equals(pixelsAfter)).toBe(false);
    await writeFile(evidence+'/native-stream-pixels.json',JSON.stringify({version:claudeVersion,before:createHash('sha256').update(pixelsBefore).digest('hex'),after:createHash('sha256').update(pixelsAfter).digest('hex'),different:!pixelsBefore.equals(pixelsAfter)},null,2));
    const offsets=await trail.evaluate(async el=>{const animation=el.getAnimations()[0];if(!animation)return [0,0];animation.pause();animation.currentTime=0;await new Promise<void>(r=>requestAnimationFrame(()=>r()));const a=parseFloat(getComputedStyle(el).strokeDashoffset);animation.currentTime=700;await new Promise<void>(r=>requestAnimationFrame(()=>r()));return [a,parseFloat(getComputedStyle(el).strokeDashoffset)];});expect(Math.abs(offsets[1]-offsets[0])).toBeGreaterThan(20);await page.screenshot({path:evidence+'/native-display-claude-'+claudeVersion+'.png'});
   }
   process.kill(pid,'SIGUSR2');await expect(rail).toHaveAttribute('data-status','response-observed');await expect(rail).toHaveAttribute('data-attention','true');await expect(rail.getByRole('status')).toContainText('Response received — check result');
   await expect(rail.getByRole('status')).not.toContainText('completed');
   const responseStyle=await rail.locator('.activity-trail').evaluate(el=>{const s=getComputedStyle(el);return {stroke:s.stroke,dash:s.strokeDasharray,animation:s.animationName};});expect(responseStyle).toEqual({stroke:'rgb(117, 203, 168)',dash:'none',animation:'none'});
   await writeFile(evidence+'/native-response-style.json',JSON.stringify({provider,version:claudeVersion,...responseStyle},null,2));
   await page.screenshot({path:evidence+'/native-response-'+provider+'.png'});
   await page.getByRole('button',{name:'Agent',exact:true}).click();await expect(rail).toHaveAttribute('data-attention','true');
   await page.getByRole('button',{name:'Open code review',exact:true}).click();await expect(rail).toHaveAttribute('data-attention','false');await page.getByRole('button',{name:'Agent',exact:true}).click();await expect(rail).toHaveAttribute('data-attention','false');
   await expect(rail).toHaveAttribute('data-status','response-observed');expect(services.review.read(null,0).state!.id).toBe(state.id);
   expect(await page.evaluate(()=>{const w=window as any;return w.activityRetainedHosts.every((el:Element,i:number)=>el===document.querySelector(i?'rift-review-terminal':'rift-ai-terminal'))&&w.activityRetainedXterms.every((el:Element,i:number)=>el===document.querySelectorAll('.xterm')[i]);})).toBe(true);
   process.kill(pid,'SIGUSR1');await expect(rail).toHaveAttribute('data-status',provider==='codex'?'starting':'session-active');
   if(provider==='claude')await expect(rail.getByRole('status')).toContainText('Activity correlation lost');
   process.kill(pid,'SIGUSR2');await expect(rail).toHaveAttribute('data-status',provider==='codex'?'response-observed':'session-active');
  }else{await expect.poll(()=>services.review.read(null,0).data).toContain('REQUEST=1');await expect(rail).toHaveAttribute('data-status','session-active');}
  expect(calls.length).toBe(count);expect(services.review.read(state.id,0).data).not.toContain('INPUT=');
  process.kill(pid,'SIGHUP');await expect(rail).toHaveAttribute('data-status','error');await expect(rail).toHaveAttribute('data-attention','true');await expect(agent).toHaveAttribute('data-status','session-active');expect(calls.length).toBe(count);
  // Managed/untrusted hooks are allowed to remain unavailable; telemetry cannot authorize them.
  policyDenied=true;
  await page.getByRole('button',{name:'Open code review',exact:true}).click();
  await page.locator('rift-review-terminal').getByRole('button',{name:'Stop session',exact:true}).click();
  await page.locator('rift-review-terminal').getByRole('button',{name:'Start review session',exact:false}).click();
  await expect.poll(()=>services.review.read(null,0).state?.status).toBe('running');
  await expect.poll(()=>services.review.read(null,0).data).toContain('READY PID=');
  const fallback=services.review.read(null,0),fallbackPid=Number(/READY PID=(\d+)/.exec(fallback.data)![1]);
  expect(fallback.state!.id).not.toBe(state.id);const fallbackCount=calls.length;
  await page.getByRole('button',{name:'Agent',exact:true}).click();
  process.kill(fallbackPid,'SIGUSR1');await expect.poll(()=>services.review.read(null,0).data).toContain('REQUEST=1');
  process.kill(fallbackPid,'SIGUSR2');await expect.poll(()=>services.review.read(null,0).data).toContain('STOP=1');
  await expect(rail).toHaveAttribute('data-status','session-active');await expect(rail).toHaveAttribute('data-attention','false');
  if(provider!=='opencode')await expect(rail.getByRole('status')).toContainText('Waiting for provider hook');
  expect(services.review.read(null,0).data).not.toContain('INPUT=');expect(calls.length).toBe(fallbackCount);
  // A native root replacement is not a renderer event injection. Retired callbacks cannot paint it.
  services.review.reset();await page.evaluate(()=>{const w=window as any;w.contextRepository={...w.contextRepository,root:'/different-root'};w.ng.getComponent(document.querySelector('rift-root')).repository.set(w.contextRepository);});
  await expect(rail).toHaveAttribute('data-status','idle');expect(errors).toEqual([]);
 }finally{services.terminal.reset();services.review.reset();await expect.poll(()=>directories.every(d=>!existsSync(d))).toBe(true);await rm(root,{recursive:true,force:true});}
});
