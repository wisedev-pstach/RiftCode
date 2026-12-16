import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {inside,noLinks,readText,hash,withFileLockRetry,syncDirectory} from '../context/io';
import type {RemoteSnapshot} from '../../shared/remote-context';
const MAX=3*1024*1024;
/** Owned cache only; never walks a checkout or follows a link. Serial callers own rollback. */
export class RemoteStore {
 private constructor(readonly directory:string){}
 static async create(userData:string,root:string):Promise<RemoteStore>{
  const data=await noLinks(resolve(userData));const repository=await noLinks(resolve(root));
  if(inside(repository,data))throw Error('Cache must be outside the repository.');
  const directory=join(data,'remote-context-snapshots');
  try{await fs.mkdir(directory,{mode:0o700})}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e}
  await noLinks(directory);const info=await fs.lstat(directory);
  if(!info.isDirectory()||process.platform!=='win32'&&(info.mode&0o077)!==0)throw Error('Unsafe non-private cache.');
  return new RemoteStore(directory);
 }
 private file(key:string){if(!/^[a-f0-9]{64}$/.test(key))throw Error('Invalid cache key.');return join(this.directory,key+'.json')}
 async read(key:string):Promise<RemoteSnapshot[]>{
  try{const {text}=await readText(this.directory,key+'.json',MAX);const value=JSON.parse(text);if(!Array.isArray(value)||value.length>8)throw Error('Invalid cache.');
   const ids=new Set<string>();let bytes=0;
   for(const s of value){
    const keys=['id','connectionId','family','url','title','body','version','fetchedAt','lastAttemptAt','lastError','included','partial','contentHash'];
    if(!s||typeof s!=='object'||Object.keys(s).length!==keys.length||Object.keys(s).some(k=>!keys.includes(k))||typeof s.id!=='string'||!s.id||ids.has(s.id)||typeof s.connectionId!=='string'||!s.connectionId||!['confluence','azure-devops'].includes(s.family)||typeof s.url!=='string'||s.url.length>4096||!s.url.startsWith('https://')||typeof s.title!=='string'||s.title.length>4096||typeof s.body!=='string'||!s.body.trim()||Buffer.byteLength(s.body)>256*1024||(s.version!==null&&(typeof s.version!=='string'||s.version.length>4096))||!Number.isSafeInteger(s.fetchedAt)||s.fetchedAt<=0||!Number.isSafeInteger(s.lastAttemptAt)||s.lastAttemptAt<s.fetchedAt||(s.lastError!==null&&(typeof s.lastError!=='string'||s.lastError.length>1024))||typeof s.included!=='boolean'||typeof s.partial!=='boolean'||s.contentHash!==hash(s.body))throw Error('Invalid cache.');
    ids.add(s.id);bytes+=Buffer.byteLength(s.body);
   }
   if(bytes>2*1024*1024)throw Error('Cache limit.');return value;}
  catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return [];throw e}
 }
 async write(key:string,sources:RemoteSnapshot[],guard:()=>void):Promise<void>{
  const target=this.file(key),text=JSON.stringify(sources);if(Buffer.byteLength(text)>MAX)throw Error('Cache limit.');
  await noLinks(this.directory);guard();
  let previous:string|null=null;
  try{previous=(await readText(this.directory,key+'.json',MAX)).text}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
  guard();const temp=join(this.directory,'.'+randomUUID()+'.tmp');let published=false,tempOwned=false;let owned:Awaited<ReturnType<typeof fs.lstat>>|null=null;
  try{
   const handle=await fs.open(temp,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|(constants.O_NOFOLLOW||0),0o600);
   tempOwned=true;
   try{await handle.writeFile(text,'utf8');await handle.sync();owned=await handle.stat()}finally{await handle.close()}
   await withFileLockRetry(async()=>{
    await noLinks(this.directory);guard();
    // Validate the destination again immediately before replacement.
    try{await noLinks(target)}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
    guard();await fs.rename(temp,target);
   },guard);
   published=true;
   await syncDirectory(this.directory);
   guard();
  }catch(error){
   if(published){
    // Roll back only this publication, never another writer's successful content.
    const identity=await fs.lstat(target).catch(()=>null);
    const own=identity&&owned&&identity.dev===owned.dev&&identity.ino===owned.ino
      ?await readText(this.directory,key+'.json',MAX):null;
    if(own&&hash(own.text)===hash(text)){
     if(previous===null)await fs.unlink(target);
     else{const undo=join(this.directory,'.'+randomUUID()+'.tmp');let undoOwned=false;try{await fs.writeFile(undo,previous,{flag:'wx',mode:0o600});undoOwned=true;await fs.rename(undo,target);undoOwned=false}finally{if(undoOwned)await fs.rm(undo,{force:true})}}
    }
   }
   throw error;
  }finally{if(tempOwned&&!published)await fs.rm(temp,{force:true})}
 }
}
export const remoteCacheKey=(root:string,comparison:unknown)=>hash(JSON.stringify([root,comparison]));
