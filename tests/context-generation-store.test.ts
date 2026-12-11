import {scratch} from './scratch';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {join} from 'node:path';
import {GenerationStore} from '../src/main/context-generation/store';
const scope={repositoryToken:'repo',comparisonToken:'comparison'};
const claim={text:'Unknown',evidence:[],uncertainty:'Fixture only'};
export const accepted:any={id:'accepted',scope,fingerprint:'a'.repeat(64),label:'Pinned fixture',provider:'claude',createdAt:123,included:false,selection:{scope,provider:'claude',sourceIds:[],includeBackground:false},content:{purpose:claim,priorities:[],files:[]}};
test('private acceptance survives token rotation only for stable comparison; stale writes retain last good',async()=>{
 const base=await fs.mkdtemp(scratch('generation-store-'));const root=join(base,'repo'),data=join(base,'data');await fs.mkdir(root);await fs.mkdir(data);
 const store=await GenerationStore.open(data,root,['pinned'],()=>{});await store.write(accepted,()=>{});
 const nextScope={repositoryToken:'new-repo',comparisonToken:'new-comparison'};
 assert.deepEqual((await store.read(nextScope,()=>{}))?.scope,nextScope);
 assert.equal((await store.read(nextScope,()=>{}))?.included,false);
 const other=await GenerationStore.open(data,root,['other'],()=>{});assert.equal(await other.read(scope,()=>{}),null);
 await assert.rejects(store.write({...accepted,createdAt:456},()=>{throw Error('stale')}),/stale/);
 assert.equal((await store.read(scope,()=>{}))?.createdAt,123);
 const entries=await fs.readdir(join(data,'context-generation'));assert.equal(entries.length,1);const target=join(data,'context-generation',entries[0]);
 await assert.rejects(store.write({...accepted,createdAt:789},()=>{if(JSON.parse(readFileSync(target,'utf8')).createdAt===789)throw Error('post-publication stale')}),/post-publication stale/);assert.equal((await store.read(scope,()=>{}))?.createdAt,123,'post-rename lifetime failure rolls back only its own publication');
 assert.equal((await fs.stat(join(data,'context-generation',entries[0]))).mode&0o777,0o600);
 await fs.chmod(target,0o644);await assert.rejects(store.read(scope,()=>{}),/private/);await fs.chmod(target,0o600);
 await fs.writeFile(join(data,'context-generation',entries[0]),'{"malicious":true}');await assert.rejects(store.read(scope,()=>{}),/Invalid/);
 await assert.rejects(GenerationStore.open(root,root,['x'],()=>{}),/outside/);await fs.rm(base,{recursive:true});
});
test('saved cited flows round-trip, legacy files remain readable and excessive steps fail',async()=>{
 const base=await fs.mkdtemp(scratch('generation-flows-'));try{
 const root=join(base,'repo'),data=join(base,'data');await fs.mkdir(root);await fs.mkdir(data);const store=await GenerationStore.open(data,root,['flows'],()=>{});
 const step={text:'Return the transformed value.',evidence:[{path:'src/a.ts',line:1}],uncertainty:null};const file={path:'src/a.ts',role:'Model',what:step,purpose:step,placement:step,watchFor:step};
 const legacy={...accepted,content:{purpose:step,priorities:[],files:[file]}};await store.write(legacy,()=>{});assert.equal((await store.read(scope,()=>{}))?.content.files[0].flows,undefined);
 const current={...legacy,content:{...legacy.content,files:[{...file,flows:[step]}]}};await store.write(current,()=>{});assert.deepEqual((await store.read(scope,()=>{}))?.content.files[0].flows,[step]);
 await assert.rejects(store.write({...current,content:{...current.content,files:[{...file,flows:Array(9).fill(step)}]}},()=>{}),/flows/);
 }finally{await fs.rm(base,{recursive:true,force:true});}
});
