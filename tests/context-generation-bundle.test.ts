import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {readText} from '../src/main/context/io';

test('code/source fingerprints do not become stale merely because native authorization tokens rotate',async()=>{
 const {createBundleReader}=await import('../src/main/context-generation/bundle');const fingerprints=[];for(const token of ['first','reopened']){const scope={repositoryToken:token,comparisonToken:token};const reader=createBundleReader({current:()=>({scope,label:'Pinned comparison',paths:['src/note.ts']}),readCode:async()=> 'export const note = 1;',sources:()=>[],background:()=>''});fingerprints.push((await reader.describe({scope,provider:'claude',sourceIds:[],includeBackground:false})).fingerprint);}assert.equal(fingerprints[0],fingerprints[1]);
});

test('native bundle authorizes current comparison paths and selected cached source IDs; arbitrary URLs and symlinks never become input',async()=>{
 const {createBundleReader}=await import('../src/main/context-generation/bundle');
 const root=await mkdtemp(join(tmpdir(),'rift-generation-bundle-'));try{await mkdir(join(root,'src'));await writeFile(join(root,'src/note.ts'),'export const note = 1;');
 const scope={repositoryToken:'r',comparisonToken:'c'};let body='Policy one';let reads=0;
 const reader=createBundleReader({current:()=>({scope,label:'Working tree',paths:['src/note.ts']}),readCode:async(path,signal)=>{reads++;return (await readText(root,path,32000,()=>{if(signal.aborted)throw Error('cancelled');})).text;},sources:()=>[{id:'policy',label:'Policy',body}],background:()=> 'Keep it private.'});
 const selection={scope,provider:'claude' as const,sourceIds:[],includeBackground:false};
 const inventory=await reader.describe(selection);assert.equal(inventory.files[0].path,'src/note.ts');assert.deepEqual(inventory.sources,[]);
 const bundle=await reader.capture({...selection,sourceIds:['policy'],includeBackground:true},new AbortController().signal);assert.equal(bundle.sources[0].body,body);assert.equal(bundle.background,'Keep it private.');assert(!JSON.stringify(bundle).includes(root));
 await assert.rejects(reader.capture({...selection,sourceIds:['https://example.invalid/arbitrary']},new AbortController().signal),/retrieved/);
 const before=await reader.describe({...selection,sourceIds:['policy']});body='Policy two';assert.notEqual((await reader.describe({...selection,sourceIds:['policy']})).fingerprint,before.fingerprint);
 await rm(join(root,'src/note.ts'));await symlink(join(root,'outside'),join(root,'src/note.ts'));await assert.rejects(reader.capture(selection,new AbortController().signal),/filesystem|symbolic|Unsafe/);
 }finally{await rm(root,{recursive:true,force:true});}
});
