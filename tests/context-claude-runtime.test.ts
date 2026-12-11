import {scratch} from './scratch';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {runTextGeneration} from '../src/main/context-generation/process';
const help='--safe-mode --print --permission-mode plan --permission-prompts none --tools --disallowedTools --strict-mcp-config --mcp-config --settings --setting-sources --disable-slash-commands --no-session-persistence --max-turns --output-format json --model';
for(const missing of [false,true])test(`newer Claude capability gate ${missing?'rejects missing tool ceiling without input':'accepts compatible release'}`,async()=>{
 const root=await mkdtemp(scratch('claude-runtime-'));try{
 const receipt=join(root,'input'),exe=join(root,'fixture');
 await writeFile(exe,`#!${process.execPath}\nconst fs=require('fs');if(process.argv.includes('--version'))console.log('2.1.999 (Claude Code)');else if(process.argv.includes('--help'))console.log(${JSON.stringify(missing?help.replace('--tools',''):help)});else{let body='';process.stdin.on('data',v=>body+=v);process.stdin.on('end',()=>{fs.writeFileSync(${JSON.stringify(receipt)},body);console.log(JSON.stringify({type:'result',subtype:'success',result:'owned fixture'}));});}`,{mode:0o700});
 const run=runTextGeneration({provider:'claude',executable:exe,scratch:root},'PRIVATE_BUNDLE',new AbortController().signal);
 if(missing){await assert.rejects(run,/Claude.*2\.1\.999.*--tools/);await assert.rejects(readFile(receipt),{code:'ENOENT'});}else{assert.equal(await run,'owned fixture');assert.equal(await readFile(receipt,'utf8'),'PRIVATE_BUNDLE');}
 }finally{await rm(root,{recursive:true,force:true});}
});
