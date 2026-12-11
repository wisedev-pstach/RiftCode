import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {runTextGeneration,claudeRequiredFlags} from '../src/main/context-generation/process';
import {validateGenerationRequest} from '../src/main/context-generation/requests';
for(const provider of ['claude','codex','opencode'] as const)test(`${provider}: validated model is a separate argv value, never shell input`,async()=>{
 const root=await mkdtemp(join(tmpdir(),'model-'));try{const exe=join(root,'fixture'),receipt=join(root,'receipt');const version={claude:'2.1.340 (Claude Code)',codex:'codex-cli 0.175.0',opencode:'2.5.0'}[provider];const output={claude:[{type:'result',subtype:'success',result:'{}'}],codex:[{type:'item.completed',item:{type:'agent_message',text:'{}'}},{type:'turn.completed'}],opencode:[{type:'text',part:{text:'{}'}},{type:'step_finish',part:{reason:'stop'}}]}[provider];
 await writeFile(exe,`#!${process.execPath}\nif(process.argv[2]==='--help'){console.log(${JSON.stringify(claudeRequiredFlags.join(' ')+' --json-schema plan none json')});process.exit(0)}if(process.argv[2]==='--version'){console.log(${JSON.stringify(version)});process.exit(0)}require('fs').writeFileSync(${JSON.stringify(receipt)},JSON.stringify(process.argv.slice(2)));process.stdin.resume();process.stdin.on('end',()=>{for(const e of ${JSON.stringify(output)}) console.log(JSON.stringify(e));});`,{mode:0o700});
 await runTextGeneration({provider,model:'synthetic/model-v1',executable:exe,scratch:root},'harmless',new AbortController().signal);const argv=JSON.parse(await readFile(receipt,'utf8'));assert.equal(argv[argv.indexOf('--model')+1],'synthetic/model-v1');
 for(const model of ['--evil','x;touch bad','a\nb','a b'])await assert.rejects(runTextGeneration({provider,model,executable:exe,scratch:root},'never sent',new AbortController().signal),/model/i);
 validateGenerationRequest('prepare',{scope:{repositoryToken:'r',comparisonToken:'c'},provider,model:'synthetic/model-v1',sourceIds:[],includeBackground:true,allSources:true});
 }finally{await rm(root,{recursive:true,force:true});}
});
