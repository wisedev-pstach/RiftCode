import {scratch} from './scratch';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {claudeRequiredFlags,runTextGeneration} from '../src/main/context-generation/process';

test('a fresh capability gate rejects Claude lacking required controls before sending bundle',async()=>{
 const root=await mkdtemp(join(tmpdir(),'rift-provider-version-'));
 try {
  const receipt=join(root,'calls.jsonl'),exe=join(root,'fixture');
  await writeFile(exe,`#!${process.execPath}\nconst claudeHelp='';const fs=require('fs');fs.appendFileSync(${JSON.stringify(receipt)},JSON.stringify(process.argv.slice(2))+'\\n');if(process.argv[2]==='--version'){console.log('2.1.285 (Claude Code)');}else if(process.argv[2]==='--help'){console.log(claudeHelp);}else{process.stdin.resume();process.stdin.on('end',()=>console.log(JSON.stringify({type:'result',subtype:'success',result:'unsafe-before-gate'})));}\n`,{mode:0o700});
  await assert.rejects(runTextGeneration({provider:'claude',executable:exe,scratch:root,apiKey:'synthetic'},'PRIVATE_BOUNDED_BUNDLE',new AbortController().signal),/Claude.*capabilities missing/);
  assert.deepEqual((await readFile(receipt,'utf8')).trim().split('\n').map(s=>JSON.parse(s)),[['--version'],['--help']]);
 } finally {await rm(root,{recursive:true,force:true});}
});

test('an unavailable executable never falls back to an existing PTY or another provider',async()=>{
 for(const provider of ['codex','opencode','claude'] as const){
  await assert.rejects(runTextGeneration({provider,executable:'/never-run-private-cli',scratch:scratch()},'bounded bundle',new AbortController().signal),/Could not start context generator/);
 }
});

test('Claude release identity is rechecked on every request rather than cached',async()=>{
 const root=await mkdtemp(join(tmpdir(),'rift-provider-fresh-'));
 try {
  const exe=join(root,'fixture'),version=join(root,'version'),receipt=join(root,'calls');
  await writeFile(version,'2.1.339 (Claude Code)');
  await writeFile(exe,`#!${process.execPath}\nconst claudeHelp=${JSON.stringify(claudeRequiredFlags.join(' ')+' plan none json')};const fs=require('fs');fs.appendFileSync(${JSON.stringify(receipt)},JSON.stringify(process.argv.slice(2))+'\\n');if(process.argv[2]==='--version'){console.log(fs.readFileSync(${JSON.stringify(version)},'utf8'));}else if(process.argv[2]==='--help'){console.log(claudeHelp);}else{process.stdin.resume();process.stdin.on('end',()=>console.log(JSON.stringify({type:'result',subtype:'success',result:'fixture'})));}\n`,{mode:0o700});
  const options={provider:'claude' as const,executable:exe,scratch:root,apiKey:'synthetic'};
  assert.equal(await runTextGeneration(options,'owned bundle',new AbortController().signal),'fixture');
  for(const invalid of ['bad (Claude Code)','2.1.339 (Other CLI)','2.1.339 (Claude Code)\nextra']){
   await writeFile(version,invalid);
   await assert.rejects(runTextGeneration(options,'must-not-send',new AbortController().signal),/Unsupported Claude CLI version/);
  }
  const calls=(await readFile(receipt,'utf8')).trim().split('\n').map(s=>JSON.parse(s));
  assert.equal(calls.filter(args=>args[0]==='--version').length,4);
  assert.equal(calls.filter(args=>args.includes('--safe-mode')).length,1);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('a hung capability probe is bounded and never receives bundle input',async()=>{
 const root=await mkdtemp(join(tmpdir(),'rift-provider-probe-'));
 try {
  const exe=join(root,'fixture'),receipt=join(root,'stdin');
  await writeFile(exe,`#!${process.execPath}\nconst fs=require('fs');process.stdin.on('data',v=>fs.appendFileSync(${JSON.stringify(receipt)},v));setInterval(()=>{},1000);\n`,{mode:0o700});
  await assert.rejects(runTextGeneration({provider:'claude',executable:exe,scratch:root,apiKey:'synthetic',timeoutMs:80},'must-not-send',new AbortController().signal),/timed out/);
  await assert.rejects(readFile(receipt),{code:'ENOENT'});
 }finally{await rm(root,{recursive:true,force:true});}
});

test('Claude error-marked envelopes never become generation previews',async()=>{
 const root=await mkdtemp(join(tmpdir(),'rift-provider-result-'));
 try {
  const exe=join(root,'fixture');
  await writeFile(exe,`#!${process.execPath}\nconst claudeHelp=${JSON.stringify(claudeRequiredFlags.join(' ')+' plan none json')};if(process.argv[2]==='--version'){console.log('2.1.339 (Claude Code)');}else if(process.argv[2]==='--help'){console.log(claudeHelp);}else{process.stdin.resume();process.stdin.on('end',()=>console.log(JSON.stringify({type:'result',subtype:'success',is_error:true,result:'must-not-preview'})));}\n`,{mode:0o700});
  await assert.rejects(runTextGeneration({provider:'claude',executable:exe,scratch:root,apiKey:'synthetic'},'owned bundle',new AbortController().signal),/Invalid generator result|did not finish/);
 } finally {await rm(root,{recursive:true,force:true});}
});
