import {scratch} from './scratch';
import {test} from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';import {join} from 'node:path';
import {runTextGeneration,claudeRequiredFlags} from '../src/main/context-generation/process';
import {fileOutputSchema} from '../src/main/context-generation/output-schema';
import {validateSemanticContext} from '../src/main/context-generation/service';
const scope={repositoryToken:'r',comparisonToken:'c'};const bundle={scope,fingerprint:'x',label:'test',files:[{path:'a.ts',body:'value',startLine:1}],sources:[],background:''};
test('Claude schema output uses structured_output rather than explanatory result text; exactly one generation',async()=>{
 const root=await mkdtemp(scratch('context-schema-'));try{const exe=join(root,'cli'),receipt=join(root,'model-calls');const c={text:'Defines value',evidence:[{path:'a.ts',line:1}],uncertainty:null};const value={purpose:c,priorities:[],files:[{path:'a.ts',role:'Model',what:c,purpose:c,placement:c,watchFor:c,flows:[c]}]};
 await writeFile(exe,`#!${process.execPath}\nif(process.argv[2]==='--version')console.log('2.1.341 (Claude Code)');else if(process.argv[2]==='--help')console.log(${JSON.stringify(claudeRequiredFlags.join(' ')+' --json-schema')});else{require('fs').appendFileSync(${JSON.stringify(receipt)},'generation\\n');if(!process.argv.includes('--json-schema'))process.exit(7);const schema=JSON.parse(process.argv[process.argv.indexOf('--json-schema')+1]);if(schema.properties.files.items.properties.path.enum[0]!=='a.ts')process.exit(8);process.stdin.resume();process.stdin.on('end',()=>console.log(JSON.stringify({type:'result',subtype:'success',result:'Structured explanation follows.',structured_output:${JSON.stringify(value)}})));}`,{mode:0o700});
 const raw=await runTextGeneration({provider:'claude',executable:exe,scratch:root,jsonSchema:fileOutputSchema(bundle)},'Explain selected file',new AbortController().signal);assert.deepEqual(validateSemanticContext(raw,bundle),value);assert.equal((await readFile(receipt,'utf8')).trim().split('\n').length,1);
 const script=await readFile(exe,'utf8');await writeFile(exe,script.replace(' --json-schema',''));await assert.rejects(runTextGeneration({provider:'claude',executable:exe,scratch:root,jsonSchema:fileOutputSchema(bundle)},'MUST_NOT_SEND',new AbortController().signal),/capabilities missing/);assert.equal((await readFile(receipt,'utf8')).trim().split('\n').length,1,'unsupported capability must block before a model invocation');
 await writeFile(exe,script.replace('structured_output:','unavailable_output:'));await assert.rejects(runTextGeneration({provider:'claude',executable:exe,scratch:root,jsonSchema:fileOutputSchema(bundle)},'Explain file',new AbortController().signal),/did not return.*structured file/);assert.equal((await readFile(receipt,'utf8')).trim().split('\n').length,2,'missing structured output must fail without an automatic paid retry');
 }finally{await rm(root,{recursive:true,force:true});}
});
test('shape errors identify only structural field paths and retain citation validation',()=>{
 assert.throws(()=>validateSemanticContext(JSON.stringify({summary:'PRIVATE_OWNER_OUTPUT',files:[]}),bundle),e=>e instanceof Error&&/\$.*purpose/.test(e.message)&&!e.message.includes('PRIVATE_OWNER_OUTPUT'));
 const c={text:'value',evidence:[{path:'a.ts',line:999}],uncertainty:null};assert.throws(()=>validateSemanticContext(JSON.stringify({purpose:c,priorities:[],files:[{path:'a.ts',role:'Model',what:c,purpose:c,placement:c,watchFor:c}]}),bundle),/citation/);
});
