import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createProviderManagedAdapter} from '../src/main/context-generation/provider-adapter';
import {providerCommand} from '../src/main/context-generation/provider-command';
import {createNativeGenerationService} from '../src/main/context-generation/native';
import {createContextService} from '../src/main/context/service';
import {runTextGeneration,claudeRequiredFlags} from '../src/main/context-generation/process';

for(const provider of ['claude','codex','opencode'] as const)test(`${provider}: unsupported version, nonzero, approval, error envelopes, timeout and disposal cannot publish output`,async()=>{
 const root=await mkdtemp(join(tmpdir(),'rift-managed-errors-'));try{
 const exe=join(root,'fixture'),modeFile=join(root,'mode'),calls=join(root,'calls');
 const version={claude:'2.1.340 (Claude Code)',codex:'codex-cli 0.175.0',opencode:'2.5.0'}[provider];
 await writeFile(exe,`#!${process.execPath}\nconst fs=require('fs');const mode=fs.readFileSync(${JSON.stringify(modeFile)},'utf8');fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify(process.argv.slice(2))+'\\n');if(process.argv[2]==='--help'){console.log(${JSON.stringify(claudeRequiredFlags.join(' ')+' --json-schema plan none json')});process.exit(0)}if(process.argv[2]==='--version'){console.log(mode==='version'?'0.0.0':${JSON.stringify(version)});process.exit(0)}process.stdin.resume();process.stdin.on('end',()=>{if(mode==='nonzero')process.exit(7);if(mode==='approval'){process.stderr.write('permission requested: write; auto-rejecting');setInterval(()=>{},1000);return}if(mode==='hang'){setInterval(()=>{},1000);return}if(mode==='overflow'){console.log('x'.repeat(200000));return}console.log(JSON.stringify({type:'error',error:{message:'synthetic denied'},result:'must-not-preview'}));});`,{mode:0o700});
 const adapter=await createProviderManagedAdapter({root,scratch:root,resolve:async p=>p===provider?exe:null});
 for(const mode of ['version','nonzero','approval','envelope','overflow']){
  await writeFile(modeFile,mode);await assert.rejects(adapter.run(provider,'MUST_NOT_PUBLISH',new AbortController().signal),mode==='version'?/Unsupported.*version/:mode==='approval'?/requires approval/:mode==='nonzero'?/failed/:mode==='overflow'?/exceeds limit/:/Invalid generator result|failed or requires approval|did not finish|ended without|failed/);
 }
 const argv=(await readFile(calls,'utf8')).trim().split('\n').map(s=>JSON.parse(s));assert.deepEqual(argv[0],['--version']);assert.equal(argv.filter(a=>a[0]==='--version').length,5,'every attempt probes again');assert.equal(argv.filter(a=>a[0]!=='--version'&&a[0]!=='--help').length,4,'unsupported version receives no bundle');
 await writeFile(modeFile,'hang');await assert.rejects(runTextGeneration({provider,executable:exe,root,scratch:root,timeoutMs:500},'bounded',new AbortController().signal),/timed out/);
 const controller=new AbortController();const cancelled=adapter.run(provider,'bounded',controller.signal);const cancelledCheck=assert.rejects(cancelled,/cancelled/);await new Promise(r=>setTimeout(r,350));controller.abort();await cancelledCheck;
 const pending=adapter.run(provider,'bounded',new AbortController().signal);const rejected=assert.rejects(pending,/cancelled/);await new Promise(r=>setTimeout(r,350));await adapter.dispose?.();await rejected;await assert.rejects(adapter.run(provider,'bounded',new AbortController().signal),/disposed/);
 }finally{await rm(root,{recursive:true,force:true})}
});

test('a headless permission request rejects even if the CLI subsequently exits successfully',async()=>{
 const root=await mkdtemp(join(tmpdir(),'rift-approval-'));try{const exe=join(root,'fixture');await writeFile(exe,`#!${process.execPath}\nprocess.stdin.resume();process.stdin.on('end',()=>{process.stderr.write('permission requested: edit (*); auto-rejecting');console.log('success')});`,{mode:0o700});await assert.rejects(providerCommand(exe,[],{cwd:root,env:process.env,input:'',timeoutMs:2000,outputLimit:1000},new AbortController().signal),/requires approval.*action needed/);}finally{await rm(root,{recursive:true,force:true})}
});

for(const provider of ['claude','codex','opencode'] as const)test(`${provider}: native-selected executable runs a fresh provider-controlled readonly session with CLI-owned login lookup`,async()=>{
 const root=await mkdtemp(join(tmpdir(),'rift-managed-'));try{
 const repo=join(root,'repo');await mkdir(repo);await writeFile(join(repo,'keep.ts'),'unchanged');
 const receipt=join(root,'receipt'),exe=join(root,'fixture');
 const version={claude:'2.1.340 (Claude Code)',codex:'codex-cli 0.175.0',opencode:'2.5.0'}[provider];
 const claim={text:'Synthetic executable receipt, not a live model result',evidence:[{path:'keep.ts',line:1}],uncertainty:'Harmless fixture only'};
 const semantic=JSON.stringify({purpose:claim,priorities:[],files:[{path:'keep.ts',role:'Other',what:claim,purpose:claim,placement:claim,watchFor:claim}]});
 const output={claude:[{type:'result',subtype:'success',result:semantic}],codex:[{type:'item.completed',item:{type:'agent_message',text:semantic}},{type:'turn.completed'}],opencode:[{type:'text',part:{text:semantic}},{type:'step_finish',part:{reason:'stop'}}]}[provider];
 await writeFile(exe,`#!${process.execPath}\nconst fs=require('fs');if(process.argv[2]==='--help'){console.log(${JSON.stringify(claudeRequiredFlags.join(' ')+' --json-schema plan none json')});process.exit(0)}if(process.argv[2]==='--version'){console.log(${JSON.stringify(version)});process.exit(0)}let body='';process.stdin.on('data',v=>body+=v);process.stdin.on('end',()=>{fs.writeFileSync(${JSON.stringify(receipt)},JSON.stringify({argv:process.argv.slice(2),body,cwd:process.cwd(),home:process.env.HOME,config:process.env.OPENCODE_CONFIG_CONTENT}));for(const e of ${JSON.stringify(output)})console.log(JSON.stringify(e));});`,{mode:0o700});
 const adapter=await createProviderManagedAdapter({root:repo,scratch:root,resolve:async p=>p===provider?exe:null});
 assert.equal(adapter.providers.find(p=>p.id===provider)?.available,true);
 assert.match(adapter.providers.find(p=>p.id===provider)!.reason!,/not.*sandbox/i);
 assert.equal(await adapter.run(provider,'UNTRUSTED_SELECTED_BUNDLE',new AbortController().signal),semantic);
 const got=JSON.parse(await readFile(receipt,'utf8'));assert.equal(got.cwd,repo);assert.equal(got.home,process.env.HOME);assert.match(got.body,/UNTRUSTED_SELECTED_BUNDLE/);
 assert(!got.argv.some((s:string)=>/bypass|yolo|resume|continue|auto$/.test(s)));
 if(provider==='claude'){assert(got.argv.includes('--safe-mode'));assert(got.argv.includes('--permission-prompts'));assert.equal(got.argv[got.argv.indexOf('--permission-mode')+1],'plan');assert(got.argv.includes('--no-session-persistence'));assert.equal(got.argv[got.argv.indexOf('--tools')+1],'Read,Glob,Grep');}
 if(provider==='codex'){assert(got.argv.includes('--ephemeral'));assert(got.argv.includes('read-only'));assert(got.argv.includes('approval_policy="never"'));assert(got.argv.includes('--ignore-user-config'));}
 if(provider==='opencode'){assert(got.argv.includes('--standalone'));assert(got.argv.includes('plan'));const c=JSON.parse(got.config);assert(c.policies.some((p:any)=>p.action==='mcp.use'&&p.effect==='deny'));assert(c.permissions.some((p:any)=>p.action==='edit'&&p.effect==='deny'));}
 assert.equal(await readFile(join(repo,'keep.ts'),'utf8'),'unchanged');
 const snapshot:any={root:repo,name:'Fixture',branch:'main',comparisonId:'working',targetBranch:null,startRevision:null,endRevision:null,files:[{path:'keep.ts',status:'modified'}],updatedAt:1};
 const binding={key:'native',epoch:'owned',snapshot};const local=await createContextService({userData:root,getRepository:()=>({snapshot,epoch:'owned'}),chooseReference:async()=>null});
 const found=await local.discover({requestId:'fixture'});if(!found.ok)throw Error('Fixture scope unavailable');const scope=found.scope;
 const native=await createNativeGenerationService({userData:root,binding,getBinding:()=>binding,local:async()=>local,sources:async()=>[{id:'cached',label:'Selected cached source',body:'UNTRUSTED_CACHED_DATA'}],background:async()=>'',adapter});
 const plan=await native.prepare({scope,provider,sourceIds:['cached'],includeBackground:false});
 await assert.rejects(native.generate({scope,planId:plan.id,requestId:'no-consent',consent:false as true}),/consent/);
 const preview=await native.generate({scope,planId:plan.id,requestId:'explicit-consent',consent:true});/* the briefing is Markdown; its structured part is a fixed placeholder and files are explained on demand */assert.deepEqual(preview.content,{purpose:{text:'See generated Markdown briefing.',evidence:[],uncertainty:'Generated, not independently verified.'},priorities:[],files:[]});assert.equal(preview.markdown,semantic);
 assert.match(JSON.parse(await readFile(receipt,'utf8')).body,/UNTRUSTED_CACHED_DATA/);
 assert.equal((await native.load({scope})).accepted,null);await native.accept({scope,previewId:preview.id});assert.equal((await native.load({scope})).accepted?.included,false);
 await native.setIncluded({scope,included:true});assert.equal((await native.load({scope})).accepted?.included,true);
 await native.dispose();await local.dispose();
 }finally{await rm(root,{recursive:true,force:true})}
});
