import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {claudeRequiredFlags} from '../src/main/context-generation/process';

test('Windows shell launchers fail closed before spawning',async()=>{
 const {runTextGeneration}=await import('../src/main/context-generation/process');const descriptor=Object.getOwnPropertyDescriptor(process,'platform')!;Object.defineProperty(process,'platform',{value:'win32'});try{await assert.rejects(runTextGeneration({provider:'claude',executable:'/never-run',scratch:tmpdir(),apiKey:'synthetic'},'x',new AbortController().signal),/native .exe CLI launcher/);}finally{Object.defineProperty(process,'platform',descriptor);}
});

test('cancellation and timeout kill harmless wrapper trees and settle even when descendants hold stdout',async()=>{
 const {runTextGeneration}=await import('../src/main/context-generation/process');const root=await mkdtemp(join(tmpdir(),'rift-generation-tree-'));const pids:number[]=[];
 try{const exe=join(root,'tree-fixture'),pidfile=join(root,'worker.pid');await writeFile(exe,`#!${process.execPath}\nconst fs=require('fs'),cp=require('child_process');if(process.argv[2]==='--version'){console.log('2.1.339 (Claude Code)');process.exit(0);}if(process.argv[2]==='--help'){console.log(${JSON.stringify(claudeRequiredFlags.join(' ')+' plan none json')});process.exit(0);}const child=cp.spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'inherit'});fs.writeFileSync(${JSON.stringify(pidfile)},String(child.pid));setInterval(()=>{},1000);\n`,{mode:0o700});
 for(const mode of ['cancel','timeout']){const controller=new AbortController();const result=runTextGeneration({provider:'claude',executable:exe,scratch:root,apiKey:'synthetic',timeoutMs:mode==='timeout'?500:5000},'x',controller.signal);const rejection=assert.rejects(result,mode==='cancel'?/cancelled/:/timed out/);let pid=0;for(let i=0;i<100&&!pid;i++){try{pid=Number(await readFile(pidfile,'utf8'));}catch{await new Promise(r=>setTimeout(r,10));}}assert(pid>0);pids.push(pid);if(mode==='cancel')controller.abort();await rejection;let alive=true;for(let i=0;i<100&&alive;i++){try{const status=await readFile(`/proc/${pid}/status`,'utf8');alive=!/^State:\s+Z/m.test(status);}catch{alive=false;}if(alive)await new Promise(r=>setTimeout(r,10));}assert.equal(alive,false,'owned worker must stop');await rm(pidfile,{force:true});}
 }finally{for(const pid of pids)try{process.kill(pid,'SIGKILL');}catch{}await rm(root,{recursive:true,force:true});}
});

test('actual harmless executable receives bounded stdin, fresh cwd and provider-managed read controls',async()=>{
 const {runTextGeneration,providerBoundaries}=await import('../src/main/context-generation/process');
 const root=await mkdtemp(join(tmpdir(),'rift-generation-process-'));try{
 const log=join(root,'receipt.json'),exe=join(root,'fixed-fixture');
 await writeFile(exe,`#!${process.execPath}\nconst fs=require('fs');if(process.argv[2]==='--version'){console.log('2.1.339 (Claude Code)');process.exit(0);}if(process.argv[2]==='--help'){console.log(${JSON.stringify(claudeRequiredFlags.join(' ')+' plan none json')});process.exit(0);}let body='';process.stdin.on('data',v=>body+=v);process.stdin.on('end',()=>{fs.writeFileSync(${JSON.stringify(log)},JSON.stringify({argv:process.argv.slice(2),body,cwd:process.cwd(),files:fs.readdirSync(process.cwd()),home:process.env.HOME,secret:process.env.RIFT_GENERATION_SECRET}));console.log(JSON.stringify({type:'result',subtype:'success',result:'{"purpose":"fixture-only"}'}));});\n`,{mode:0o700});
 process.env.RIFT_GENERATION_SECRET='must-not-inherit';
 const result=await runTextGeneration({provider:'claude',executable:exe,scratch:root,apiKey:'synthetic-not-a-key'},'bounded code and cached Confluence body',new AbortController().signal);
 assert.equal(result,'{"purpose":"fixture-only"}');const receipt=JSON.parse(await readFile(log,'utf8'));
 assert(receipt.argv.includes('--safe-mode'));assert.equal(receipt.argv[receipt.argv.indexOf('--tools')+1],'Read,Glob,Grep');assert(receipt.argv.includes('--strict-mcp-config'));assert(receipt.argv.includes('--no-session-persistence'));assert.deepEqual(receipt.files,['mcp.json']);assert.equal(receipt.secret,undefined);assert.equal(receipt.body,'bounded code and cached Confluence body');assert.equal(receipt.home,process.env.HOME);
 for(const provider of ['codex','opencode'] as const){assert.equal(providerBoundaries.find(p=>p.id===provider)?.available,true);await assert.rejects(runTextGeneration({provider,executable:exe,scratch:root},'x',new AbortController().signal),/Unsupported.*version/);}
 }finally{delete process.env.RIFT_GENERATION_SECRET;await rm(root,{recursive:true,force:true});}
});
