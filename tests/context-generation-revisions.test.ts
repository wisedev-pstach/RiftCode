import {scratch} from './scratch';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {createRevisionReader} from '../src/main/context-generation/revision-reader';
test('working tree reads are bounded and identity-fenced; links and post-capture root replacement fail',async()=>{
 const base=await fs.mkdtemp(scratch('generation-working-')),root=join(base,'repo');await fs.mkdir(root);await fs.writeFile(join(root,'a.ts'),'working\n');
 const snapshot:any={root,startRevision:'a'.repeat(40),endRevision:null,files:[{path:'a.ts',status:'modified'}]};let current=true;const reader=await createRevisionReader(snapshot,()=>{if(!current)throw Error('epoch changed')});
 assert.equal(await reader('a.ts',new AbortController().signal),'working\n');await fs.writeFile(join(root,'a.ts'),'x'.repeat(32001));await assert.rejects(reader('a.ts',new AbortController().signal),/limit/);await fs.unlink(join(root,'a.ts'));await fs.symlink('/etc/passwd',join(root,'a.ts'));await assert.rejects(reader('a.ts',new AbortController().signal),/Unsafe/);await fs.unlink(join(root,'a.ts'));await fs.writeFile(join(root,'a.ts'),'safe');
 await fs.rename(root,join(base,'previous'));await fs.mkdir(root);await fs.writeFile(join(root,'a.ts'),'replacement');await assert.rejects(reader('a.ts',new AbortController().signal),/identity changed/);current=false;await assert.rejects(reader('a.ts',new AbortController().signal),/epoch changed/);await fs.rm(base,{recursive:true});
});
test('reads pinned commit and deleted preimage, never dirty checkout; rejects symbolic revisions and unlisted paths',async()=>{
 const root=await fs.mkdtemp(scratch('generation-revisions-'));
 const git=(...a:string[])=>execFileSync('git',a,{cwd:root,encoding:'utf8'}).trim();
 git('init','-q');git('config','user.email','fixture@example.invalid');git('config','user.name','Fixture');
 await fs.writeFile(join(root,'a.ts'),'old\n');git('add','.');git('commit','-qm','first');const start=git('rev-parse','HEAD');
 await fs.writeFile(join(root,'a.ts'),'pinned\n');git('commit','-qam','second');const end=git('rev-parse','HEAD');
 await fs.writeFile(join(root,'a.ts'),'dirty\n');
 const snapshot:any={root,startRevision:start,endRevision:end,files:[{path:'a.ts',status:'modified'}]};
 const reader=await createRevisionReader(snapshot,()=>{});
 const oldGitDir=process.env.GIT_DIR;process.env.GIT_DIR=join(root,'not-authorized.git');try{assert.equal(await reader('a.ts',new AbortController().signal),'pinned\n');}finally{if(oldGitDir===undefined)delete process.env.GIT_DIR;else process.env.GIT_DIR=oldGitDir;}
 assert.equal(await reader('a.ts',new AbortController().signal),'pinned\n');
 assert.equal(await (await createRevisionReader({...snapshot,files:[{path:'a.ts',status:'deleted'}]},()=>{}))('a.ts',new AbortController().signal),'old\n');
 await assert.rejects(reader('b.ts',new AbortController().signal),/scope/);
 await assert.rejects(createRevisionReader({...snapshot,endRevision:'HEAD'},()=>{}),/pinned/);
 await fs.rm(root,{recursive:true});
});
