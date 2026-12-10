import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createContextService} from '../src/main/context/service';
test('generation evidence uses only granted local attachments; forget and replacement revoke the snapshot',async()=>{
 const root=await mkdtemp(join(tmpdir(),'evidence-'));try{const repo=join(root,'repo'),doc=join(root,'policy.md');await mkdir(repo);await writeFile(doc,'SYNTHETIC_LOCAL_POLICY: expire after one day.');const snapshot:any={root:repo,branch:'main',files:[],comparisonId:'working'};
 let selected=doc;const local=await createContextService({userData:root,getRepository:()=>({snapshot,epoch:'x'}),chooseReference:async()=>selected});const found=await local.discover({requestId:'discover'});if(!found.ok)throw Error(found.message);const scope=found.scope;
 const picked=await local.chooseReference({scope,requestId:'pick',kind:'file'});if(!picked.ok||!picked.value)throw Error('fixture pick failed');
 const evidence=await local.generationEvidence({scope,requestId:'evidence'});assert.equal(evidence.ok,true);if(!evidence.ok)throw Error(evidence.message);assert.match(evidence.value.sources[0].body,/SYNTHETIC_LOCAL_POLICY/);assert.equal(evidence.value.resources[0].path,doc);
 await local.forgetReference({scope,requestId:'forget',referenceId:picked.value.referenceId});const forgotten=await local.generationEvidence({scope,requestId:'after-forget'});assert.ok(forgotten.ok);if(forgotten.ok)assert.equal(forgotten.value.sources.length,0);selected=join(root,'credentials.md');await writeFile(selected,'Do not share synthetic credentials fixture.');await local.chooseReference({scope,requestId:'sensitive-pick',kind:'file'});const denied=await local.generationEvidence({scope,requestId:'sensitive-evidence'});assert.equal(denied.ok,false);if(!denied.ok)assert.match(denied.message,/sensitive|credential/i);await local.dispose();
 }finally{await rm(root,{recursive:true,force:true});}
});
