import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,mkdir,rm,utimes,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createModificationFilter} from '../src/main/repository-watch';

const change=(...paths:string[])=>new Map(paths.map(path=>[path,false] as const));

test('on Windows a file that was only read is not a change; edits, renames and unknowns are',async()=>{
 const root=await mkdtemp(join(tmpdir(),'rift-watch-'));try{
  await mkdir(join(root,'src'));await writeFile(join(root,'src','old.ts'),'old');await writeFile(join(root,'src','edited.ts'),'before');
  const past=new Date(Date.now()-3_600_000);await utimes(join(root,'src','old.ts'),past,past);await utimes(join(root,'src','edited.ts'),past,past);
  const filter=createModificationFilter(root,'win32');filter.loadStarted();
  // Reading bumps only the access time: modification time still predates the load.
  assert.deepEqual(await filter.modified(change('src/old.ts','src/edited.ts','src')),[]);
  await writeFile(join(root,'src','edited.ts'),'after, longer');
  assert.deepEqual(await filter.modified(change('src/old.ts','src/edited.ts')),['src/edited.ts']);
  // Seen again with nothing new: still not a change.
  assert.deepEqual(await filter.modified(change('src/edited.ts')),[]);
  // Same size, newer modification time.
  const next=new Date((await stat(join(root,'src','edited.ts'))).mtimeMs+5_000);await utimes(join(root,'src','edited.ts'),next,next);
  assert.deepEqual(await filter.modified(change('src/edited.ts')),['src/edited.ts']);
  assert.deepEqual(await filter.modified(new Map([['src/old.ts',true],['src/gone.ts',false],['',true]])),['src/old.ts','src/gone.ts','']);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('a file written after the load started counts even when first seen',async()=>{
 const root=await mkdtemp(join(tmpdir(),'rift-watch-'));try{
  const filter=createModificationFilter(root,'win32');filter.loadStarted(Date.now()-10_000);
  await writeFile(join(root,'new.ts'),'x');
  assert.deepEqual(await filter.modified(change('new.ts')),['new.ts']);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('other platforms report content changes only and are passed through untouched',async()=>{
 const filter=createModificationFilter('/nowhere','darwin');
 assert.deepEqual(await filter.modified(change('a.ts','dir')),['a.ts','dir']);
});
