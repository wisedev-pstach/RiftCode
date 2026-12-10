import * as fs from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import type {RepositorySnapshot} from '../../shared/contracts';
import {noLinks,readText,relativePath} from '../context/io';
const execute=promisify(execFile);
/** Snapshot paths and full object IDs come exclusively from main's comparison. */
export async function createRevisionReader(snapshot:RepositorySnapshot,guard:()=>void){
 guard();const root=await noLinks(snapshot.root);guard();const identity=await fs.lstat(root);guard();
 for(const revision of [snapshot.startRevision,snapshot.endRevision])if(revision!==null&&!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision))throw Error('Comparison requires pinned full revisions');
 const check=async(signal:AbortSignal)=>{guard();if(signal.aborted)throw Error('Generation cancelled');await noLinks(root);const current=await fs.lstat(root);guard();if(current.dev!==identity.dev||current.ino!==identity.ino)throw Error('Repository identity changed')};
 const pinned=new Map<string,string>();let pinnedBytes=0;
 return async(path:string,signal:AbortSignal):Promise<string>=>{
  await check(signal);const file=snapshot.files.find(f=>f.path===path);if(!file||!relativePath(path)||file.binary)throw Error('File outside authorized text scope');
  const revision=file.status==='deleted'?snapshot.startRevision:snapshot.endRevision;
  if(revision===null){const named=await noLinks(root,path);const info=await fs.lstat(named);await check(signal);const value=await readText(root,path,32000,()=>{guard();if(signal.aborted)throw Error('Generation cancelled')},{root:identity,file:info});await check(signal);return value.text;}
  if(pinned.has(path)){await check(signal);return pinned.get(path)!;}
  // Resolve exact tree entry first: reject symlink/submodule modes; bound blob size before allocation.
  const git=async(args:string[],maxBuffer=4096)=>{await check(signal);const result=await execute('git',args,{cwd:root,encoding:'utf8',maxBuffer,timeout:5000,signal,windowsHide:true,env:{...Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('GIT_'))),GIT_NO_REPLACE_OBJECTS:'1',GIT_OPTIONAL_LOCKS:'0',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null'}});await check(signal);return result.stdout;};
  const entry=await git(['ls-tree','-z',revision,'--',path]);
  const match=/^100(?:644|755) blob ([a-f0-9]{40}|[a-f0-9]{64})\t([^\0]+)\0$/.exec(entry);
  if(!match||match[2]!==path)throw Error('Comparison entry is unavailable or unsafe');
  const size=Number((await git(['cat-file','-s',match[1]])).trim());if(!Number.isSafeInteger(size)||size<0||size>32000)throw Error('Comparison text exceeds 32000 byte bound');
  const body=await git(['cat-file','blob',match[1]],32001);
  if(Buffer.byteLength(body)!==size||body.includes('\ufffd')||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(body))throw Error('Comparison blob is not bounded UTF-8 text');if(pinnedBytes+size<=8000000){pinned.set(path,body);pinnedBytes+=size;}return body;
 };
}
