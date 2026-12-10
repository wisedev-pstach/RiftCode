import {test} from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';import {realpathSync} from 'node:fs';import {execFileSync} from 'node:child_process';
import {createContextService} from '../src/main/context/service';import {createNativeGenerationService} from '../src/main/context-generation/native';import {createProviderManagedAdapter} from '../src/main/context-generation/provider-adapter';import {claudeRequiredFlags} from '../src/main/context-generation/process';

// End to end through the native service and a warm stream-json CLI fixture: after a briefing, the
// background queue must explain and save every remaining file without any click.
test('native background queue explains and saves every file through warm sessions',async()=>{
 const base=await mkdtemp(join(realpathSync(tmpdir()),'background-native-'));let native:any,local:any,adapter:any;try{
 const repo=join(base,'repo');await mkdir(repo);const paths=Array.from({length:8},(_,i)=>`src/f${i}.ts`);await mkdir(join(repo,'src'));
 for(const [i,p] of paths.entries())await writeFile(join(repo,p),`export const v${i}=${i};\n`);
 const git=(...args:string[])=>execFileSync('git',args,{cwd:repo,encoding:'utf8',env:{...process.env,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'}}).trim();git('init','-q');git('add','.');git('-c','user.name=F','-c','user.email=f@example.invalid','commit','-qm','f');const revision=git('rev-parse','HEAD');
 const snapshot:any={root:repo,name:'Fixture',branch:'main',comparisonId:'fixed',targetBranch:null,startRevision:revision,endRevision:revision,files:paths.map(path=>({path,status:'modified'})),updatedAt:1};const binding={key:'owned',epoch:'one',snapshot};
 local=await createContextService({userData:base,getRepository:()=>({snapshot,epoch:'one'}),chooseReference:async()=>null});const discovery=await local.discover({requestId:'test'});const scope=(discovery as any).scope;
 const exe=join(base,'cli');
 await writeFile(exe,`#!${process.execPath}
if(process.argv[2]==='--version'){console.log('2.1.341 (Claude Code)');process.exit(0)}
if(process.argv[2]==='--help'){console.log(${JSON.stringify(claudeRequiredFlags.join(' ')+' --effort --input-format --verbose --output-format')});process.exit(0)}
const answer=input=>{const m=/FILE "([^"]+)"/.exec(input);if(!m)return '# Briefing\\n\\nFixture briefing.';const c={t:'Explains '+m[1],l:[1]};return JSON.stringify({role:'Model',what:c,why:c,flow:[c],risks:[]});};
if(process.argv.includes('stream-json')){let buf='';process.stdin.on('data',d=>{buf+=d;let i;while((i=buf.indexOf('\\n'))>=0){const line=buf.slice(0,i);buf=buf.slice(i+1);if(!line.trim())continue;const msg=JSON.parse(line);setTimeout(()=>console.log(JSON.stringify({type:'result',subtype:'success',result:answer(msg.message.content)})),20);}});}
else{let input='';process.stdin.on('data',x=>input+=x);process.stdin.on('end',()=>console.log(JSON.stringify({type:'result',subtype:'success',result:answer(input)})));}
`,{mode:0o700});
 adapter=await createProviderManagedAdapter({root:repo,scratch:base,resolve:async p=>p==='claude'?exe:null});
 native=await createNativeGenerationService({userData:base,binding,getBinding:()=>binding,local:async()=>local,sources:async()=>[{id:'notes',label:'Notes',body:'NOTES'}],background:async()=>'BACKGROUND',adapter});
 const plan=await native.prepare({scope,provider:'claude',purpose:'briefing',allSources:true,sourceIds:[],includeBackground:true});
 const preview=await native.generate({scope,planId:plan.id,requestId:'b',consent:true});await native.accept({scope,previewId:preview.id});
 let state:any;for(let i=0;i<200;i++){state=await native.load({scope});if(state.accepted.content.files.length===paths.length&&state.participation)break;await new Promise(r=>setTimeout(r,100));}
 assert.deepEqual(state.background&&[state.background.done,state.background.total],[paths.length,paths.length],'every file explained in the background');
 assert.ok(state.accepted.content.files.every((f:any)=>Array.isArray(f.risks)));
 assert.ok(state.quickFiles?.length===paths.length);assert.ok(state.participation);
 }finally{await native?.dispose?.();await adapter?.dispose?.();await local?.dispose?.();await rm(base,{recursive:true,force:true});}
});
