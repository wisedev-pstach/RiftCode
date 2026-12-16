import {createHash,randomUUID} from 'node:crypto';
import {lstat,open,readlink,realpath,unlink} from 'node:fs/promises';
import {constants,lstatSync,realpathSync} from 'node:fs';
import {join,resolve} from 'node:path';
import type {GitWorkspaceApi,GitWorkspaceState,GitWorkspaceResult} from '../../shared/git-workspace';
import {runGit,GitFailure} from './process';
import {literalGitPath} from './ipc';
export interface GitBinding {key:string;epoch:string;root:string}
export interface GitOptions {getBinding():GitBinding|null;busyReason():string|null;creationBusyReason?():string|null;onChanged(binding:GitBinding):Promise<void>}
const hash=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
async function boundedFile(path:string,limit=16*1024*1024):Promise<Buffer>{
 const file=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
 try{const st=await file.stat();if(!st.isFile()||st.size>limit)throw new GitFailure('unsupported','File exceeds safe regular-file limit.');const buffer=Buffer.alloc(st.size+1);const {bytesRead}=await file.read(buffer,0,buffer.length,0);if(bytesRead!==st.size)throw new GitFailure('unsupported','File changed during bounded read; refresh.');return buffer.subarray(0,bytesRead);}finally{await file.close();}
}
export function displayDestination(value:string):string {
 try {if(/[\r\n]/.test(value))return 'Multiple destinations (unsupported)';const u=new URL(value);u.username='';u.password='';u.search='';u.hash='';return u.toString();}catch{if(value.includes('://'))return 'Unsupported configured destination';return value.replace(/^[^/@\s]+@/,'').split(/[?#]/)[0].slice(0,512);}
}
async function pathFingerprint(root:string,path:string,charge:(size:number)=>void=()=>{}):Promise<string>{
 let cursor=root;
 try{
  for(const part of path.split('/')){
   cursor=join(cursor,part);const info=await lstat(cursor);
   if(info.isSymbolicLink())return cursor===join(root,path)?'link:'+hash(await readlink(cursor)):'linked-parent';
   if(!info.isDirectory()){
    if(cursor!==join(root,path)||!info.isFile())return 'nonregular';
    charge(info.size);
    return 'file:'+hash(await boundedFile(cursor));
   }
  }
 }catch(e){if(!['ENOENT','ENOTDIR'].includes((e as NodeJS.ErrnoException).code??''))throw e;return 'deleted';}
 return 'nonregular';
}
export function createGitWorkspaceService(options:GitOptions):GitWorkspaceApi & {isMutating():boolean;isSwitchingForCreation():boolean} {
 const salt=randomUUID();let running=false,mutating=false;
 let switchingForCreation=false;
 const operations=new Map<string,AbortController>();
 const id=(value:string)=>hash(salt+value);
 const binding=()=>{const b=options.getBinding();if(!b)throw Error('Repository unavailable.');return b;};
 const guard=(b:GitBinding)=>{const now=binding();if(now.key!==b.key||now.epoch!==b.epoch||now.root!==b.root)throw Object.assign(Error('Repository scope changed. Refresh; a dispatched Git operation may have completed.'),{code:'stale'});};
 const resultError=(error:unknown):GitWorkspaceResult<never>=>{const code=(error as any)?.code;const known=['invalid','stale','busy','dirty','unsupported','conflict','cancelled','timeout','failed'].includes(code);return {ok:false,code:known?code:'failed',message:known&&error instanceof Error?error.message:'Native Git action or inspection failed. A dispatched operation may have completed. Refresh and inspect the repository in CLI; no rollback or automatic retry was attempted.'};};
 async function inspect(b:GitBinding,signal?:AbortSignal){
  guard(b);const root=await realpath(b.root),rs=await lstat(root);
  if(!rs.isDirectory())throw new GitFailure('failed','Repository folder is unavailable. Reopen the repository.');
  const git=(...args:string[])=>runGit(root,args,signal);
  // Git prints forward slashes on Windows while realpath returns native separators; resolve() is a no-op for POSIX absolute paths.
  const top=resolve((await git('rev-parse','--show-toplevel')).trimEnd());
  const requested=resolve(b.root);
  const sameRoot=process.platform==='win32'?root.toLowerCase()===requested.toLowerCase():root===requested;
  if(!sameRoot||(top!==root&&await realpath(top)!==root))
   throw new GitFailure('failed','Repository root mismatch. Reopen the repository from its actual location.');
  const gd=(await git('rev-parse','--absolute-git-dir')).trim(),gs=await lstat(gd);
  const head=(await git('rev-parse','--verify','HEAD').catch(()=>'' )).trim()||null;
  const branchRef=(await git('symbolic-ref','--quiet','HEAD').catch(()=>'' )).trim()||null;
  const branch=branchRef?.startsWith('refs/heads/')?branchRef.slice('refs/heads/'.length):null;
  const refs=await git('for-each-ref','--format=%(refname)%00%(objectname)%00%(upstream)%00%(upstream:remotename)%00%(upstream:remoteref)','refs/heads/');
  const rows=refs.trimEnd().split(/\r?\n/).filter(Boolean).map(line=>line.split('\0'));
  const branches=rows.map(row=>({id:id('branch:'+row[0]),name:row[0].slice('refs/heads/'.length),current:row[0]===branchRef}));
  const current=rows.find(row=>row[0]===branchRef);
  if(rows.length>200)throw new GitFailure('unsupported','Too many local branches.');
  const operationFiles=['MERGE_HEAD','CHERRY_PICK_HEAD','REVERT_HEAD','rebase-merge','rebase-apply','sequencer'];
  const unfinished:string[]=[];for(const name of operationFiles){try{await lstat(join(gd,name));unfinished.push(name);}catch(e){if((e as any).code!=='ENOENT')throw e;}}
  const remoteNames=(await git('remote')).trim().split(/\r?\n/).filter(Boolean);
  if(remoteNames.length>20)throw new GitFailure('unsupported','Too many configured remotes.');
  const remotes=[];const destinations=new Map<string,string>();
  for(const name of remoteNames){const url=(await git('remote','get-url','--push','--all','--',name)).trim();destinations.set(name,url);
   const source=(await git('remote','get-url','--',name)).trim();
   remotes.push({id:id('remote:'+name),name,displayDestination:displayDestination(source)});}
  // Read configuration without invoking helpers, then suppress all clean/process
  // drivers for status. Explicit writes still run ordinary hooks and filters.
  const config=await git('config','--null','--list');
  const filterNames=[...new Set(config.split('\0').map(entry=>entry.split('\n')[0]).filter(key=>/^filter\..*\.(clean|smudge|process|required)$/.test(key)).map(key=>key.replace(/\.(clean|smudge|process|required)$/,'')))];
  const readFlags=filterNames.flatMap(key=>['-c',`${key}.clean=`,'-c',`${key}.smudge=`,'-c',`${key}.process=`,'-c',`${key}.required=false`]);
  if(readFlags.length>400)throw new GitFailure('unsupported','Too many configured filters.');
  const raw=await git(...readFlags,'-c','submodule.recurse=false','status','--porcelain=v1','-z','--untracked-files=all','--no-renames','--ignore-submodules=all');
  const entries=raw.split('\0').filter(Boolean);if(entries.length>500)throw new GitFailure('unsupported','Too many changed files (limit 500). Use CLI.');
  const changes=entries.map(entry=>({path:entry.slice(3),status:entry.slice(0,2),staged:entry[0]!==' '&&entry[0]!=='?',unstaged:entry[1]!==' ',untracked:entry.startsWith('??')}));
  const fingerprints=new Map<string,string>();let totalBytes=0;
  for(const c of changes){
   fingerprints.set(c.path,await pathFingerprint(root,c.path,size=>{
    totalBytes+=size;if(totalBytes>32*1024*1024)throw new GitFailure('unsupported','Changed files exceed 32 MB fingerprint budget.');
   }));
  }
  // Emit just modes on large checkouts. Older Git versions only support --stage.
  let hasSubmodule:boolean;
  try{hasSubmodule=(await git('ls-files','--format=%(objectmode)','-z')).split('\0').includes('160000');}
  catch(error){
   if(!(error instanceof GitFailure)||error.code!=='failed')throw error;
   hasSubmodule=(await git('ls-files','--stage','-z')).split('\0').some(entry=>entry.startsWith('160000 '));
  }
  const unsupportedIndex=hasSubmodule||/core\.sparsecheckout\ntrue\0/i.test(config);
  const indexPath=(await git('rev-parse','--git-path','index')).trim();let index:Buffer=Buffer.alloc(0);try{index=await boundedFile(resolve(root,indexPath));}catch(e){if((e as any).code!=='ENOENT')throw e;}
  const commits=head?(await git('log','-20','--format=%H%x00%s%x00%an%x00%aI')).trimEnd().split('\n').filter(Boolean).map(line=>{const [oid,subject,author,date]=line.split('\0');return {oid,subject,author,date};}):[];
  const identity=JSON.stringify([root,rs.dev,rs.ino,gd,gs.dev,gs.ino]);
  const source=remotes.find(r=>r.name===current?.[3]);
  const pullFrom=source&&current?.[4]?.startsWith('refs/heads/')&&!source.name.startsWith('-')
   ?source.name+'/'+current[4].slice('refs/heads/'.length)+' ('+source.displayDestination+')':null;
  const state:GitWorkspaceState={pullFrom,scope:{repositoryToken:id(b.key+identity),comparisonToken:id(b.epoch)},stateToken:id(JSON.stringify([identity,head,branch,refs,raw,[...fingerprints],hash(index),hash(config),unfinished,[...destinations]])),branch,head,upstream:current?.[2]?`${current[3]} → ${current[4]} (${displayDestination(destinations.get(current[3])||'local repository')})`:null,branches,remotes,changes,commits,busyReason:options.busyReason(),partial:unsupportedIndex};
  const branchRefs=new Map(rows.map(row=>[id('branch:'+row[0]),row[0]]));
  guard(b);return {root,state,current,branchRef,branchRefs,destinations,fingerprints,identity,unfinished,gd,rootDev:rs.dev,rootIno:rs.ino,gitDev:gs.dev,gitIno:gs.ino};
 }
 return {
  isMutating:()=>mutating,
  isSwitchingForCreation:()=>switchingForCreation,
  async load(input){if(running)return {ok:false,code:'busy',message:'A Git operation is running.'};running=true;try{const controller=new AbortController();operations.set(input.requestId,controller);return {ok:true,value:(await inspect(binding(),controller.signal)).state};}catch(e){return resultError(e);}finally{operations.delete(input.requestId);running=false;}},
  async execute(input){
   if(running)return {ok:false,code:'busy',message:'A Git operation is running.'};running=true;mutating=true;
   switchingForCreation=input.action.kind==='creation-checkout-master';
   let b:GitBinding|undefined,dispatched=false,refreshed=false;
   try{
    b=binding();const controller=new AbortController();operations.set(input.requestId,controller);
    const before=await inspect(b,controller.signal),s=before.state,action=input.action;
    const refuse=(code:string,message:string):never=>{throw Object.assign(Error(message),{code});};
    if(input.scope.repositoryToken!==s.scope.repositoryToken||input.scope.comparisonToken!==s.scope.comparisonToken||input.stateToken!==s.stateToken)refuse('stale','Git state changed. Refresh before confirming again.');
    const checkBusy=()=>{const reason=options.busyReason()||(switchingForCreation?options.creationBusyReason?.():null);if(reason)refuse('busy',reason);};
    checkBusy();
    if(s.partial)refuse('unsupported','Submodules or sparse checkout are unsupported; use CLI.');
    if(!s.head||(!s.branch&&!switchingForCreation))refuse('unsupported','Detached or unborn HEAD is unsupported. Use CLI.');
    if(before.unfinished.length||s.changes.some(c=>/U|AA|DD/.test(c.status)))refuse('conflict','Unresolved conflicts or unfinished merge/rebase/cherry-pick. Use CLI.');
    let args:string[];
    const untracked:string[]=[];
    if(action.kind==='creation-checkout-master'){
     if(s.branch==='master'||!s.branches.some(branch=>branch.name==='master'))refuse('invalid','Checkout requires a different current branch and an existing local master.');
     if(s.changes.length&&action.discardChanges!==true)refuse('dirty','Confirm discarding the current uncommitted changes before switching.');
     for(const change of s.changes.filter(change=>change.untracked)){
      try{literalGitPath(change.path);}catch{refuse('unsupported','An untracked path requires manual cleanup before switching.');}
      const state=before.fingerprints.get(change.path)??'';
      if(!/^(file|link):/.test(state))refuse('unsupported','An untracked directory or special file requires manual cleanup before switching.');
      untracked.push(change.path);
     }
     args=['switch','--no-guess','--no-overwrite-ignore','--no-recurse-submodules',...(s.changes.length?['--discard-changes']:[]),'--','master'];
    }else if(action.kind==='checkout'){
     if(s.changes.length)refuse('dirty','Checkout requires a clean index and worktree. No stash or reset was attempted.');
     const target=before.branchRefs.get(action.branchId);if(!target)refuse('invalid','Unknown local branch.');
     args=['switch','--no-guess','--',target!.slice('refs/heads/'.length)];
    }else if(action.kind==='commit'){
     if(!action.paths.length||action.paths.length>100||new Set(action.paths).size!==action.paths.length||!action.message.trim()||action.message.length>10000||action.message.includes('\0'))refuse('invalid','Select 1–100 changed paths and enter a commit message.');
     for(const path of action.paths){
      if(!path||path.length>4096||path.includes('\\')||path.includes('\0')||path.startsWith('/')||path.split('/').some(p=>!p||p==='.'||p==='..'||p==='.git'))refuse('invalid','Invalid literal repository path.');
      const c=s.changes.find(change=>change.path===path);if(!c)refuse('invalid','Path is not in current changed inventory.');
      if(c!.untracked||(c!.staged&&c!.unstaged))refuse('unsupported','Selected untracked or partially staged files are unsupported. Stage new files explicitly or use CLI to preserve partial staging.');
      let cursor=b.root;for(const component of path.split('/')){cursor=join(cursor,component);try{const info=await lstat(cursor);if(info.isSymbolicLink()||(!info.isFile()&&!info.isDirectory()))refuse('unsupported','Symlinks and special files are unsupported.');if(cursor===join(b.root,path)&&info.isDirectory())refuse('unsupported','Submodules and directories are unsupported.');}catch(e){if((e as any).code!=='ENOENT')throw e;}}
     }
     args=['commit','--only','-m',action.message,'--',...action.paths];
    }else if(action.kind==='fetch'){
     const remote=s.remotes.find(remote=>remote.id===action.remoteId);if(!remote||!remote.name||remote.name.startsWith('-'))refuse('invalid','Unknown configured remote.');
     args=['fetch','--no-prune','--no-prune-tags','--no-tags','--no-recurse-submodules','--',remote!.name];
    }else if(action.kind==='pull'){
     if(!s.pullFrom)refuse('unsupported','Configure a remote tracking branch before pulling.');
     if(s.changes.length)refuse('dirty','Pull requires a clean working tree. Commit or stash your changes first.');
     // Pin both arguments to the reviewed upstream, independently of the Fetch dropdown.
     args=['pull','--ff-only','--no-rebase','--no-autostash','--no-recurse-submodules','--no-tags','--no-prune','--',before.current![3],before.current![4]];
    }else if(action.kind==='push'){
     const remote=before.current?.[3],destination=before.current?.[4];
     if(!remote||!destination?.startsWith('refs/heads/')||!s.remotes.some(r=>r.name===remote)||remote.startsWith('-'))refuse('unsupported','No supported existing upstream. Configure it explicitly in CLI first.');
     if((before.destinations.get(remote!)||'').split('\n').length!==1)refuse('unsupported','Multiple push destinations are unsupported.');
     args=['-c',`remote.${remote}.mirror=false`,'push','--porcelain','--no-force','--no-follow-tags','--recurse-submodules=no','--',remote!,`${before.branchRef}:${destination}`];
    }else if(action.kind==='merge'){
     if(s.changes.length)refuse('dirty','Fast-forward merge requires a clean index and worktree.');
     const target=before.branchRefs.get(action.branchId);if(!target)refuse('invalid','Unknown local branch.');
     try{await runGit(b.root,['merge-base','--is-ancestor',s.head!,target!],controller.signal);}catch(e){if(e instanceof GitFailure&&e.code==='failed')refuse('conflict','Not a fast-forward. Use CLI; no conflict resolution or stash was attempted.');throw e;}
     args=['merge','--ff-only','--no-autostash','--no-edit','--',target!];
    }else return {ok:false,code:'invalid',message:'Unsupported Git action.'};
    const fresh=await inspect(b,controller.signal);if(fresh.state.stateToken!==s.stateToken)refuse('stale','Git state changed before dispatch.');
    const assertIdentity=()=>{
     guard(b!);const rootNow=lstatSync(b!.root),gitNow=lstatSync(fresh.gd);
     if(rootNow.isSymbolicLink()||!rootNow.isDirectory()||realpathSync(b!.root)!==fresh.root||rootNow.dev!==fresh.rootDev||rootNow.ino!==fresh.rootIno||gitNow.dev!==fresh.gitDev||gitNow.ino!==fresh.gitIno)refuse('stale','Repository identity changed before dispatch.');
    };
    assertIdentity();checkBusy();
    const network=action.kind==='pull'||action.kind==='fetch'||action.kind==='push';
    dispatched=true;await runGit(b.root,[`--git-dir=${fresh.gd}`,`--work-tree=${b.root}`,...args],controller.signal,network?120_000:30_000);
    guard(b);
    if(untracked.length){
     const active=(await runGit(b.root,['symbolic-ref','HEAD'],controller.signal)).trim();
     if(active!=='refs/heads/master')refuse('stale','HEAD changed after checkout. Untracked files were kept.');
     const tracked=new Set((await runGit(b.root,['ls-files','--cached','-z'],controller.signal)).split('\0'));
     for(const path of untracked){
      assertIdentity();
      const current=await pathFingerprint(b.root,path);
      if(current==='deleted')continue;
      if(tracked.has(path)||controller.signal.aborted||current!==fresh.fingerprints.get(path))refuse('stale','Switched to master, but an untracked file changed during checkout. Check remaining files before continuing.');
      assertIdentity();await unlink(join(b.root,path));
     }
    }
    refreshed=true;try{await options.onChanged(b);}catch{throw new GitFailure('failed','Git completed but Context refresh failed. Refresh manually before repeating the operation.');}
    // Read back only after native publication settles. Keep the original intent
    // fence: an external root/comparison change must never rebase this operation.
    const after=(await inspect(b)).state;
    return {ok:true,value:{kind:action.kind,detail:action.kind==='pull'?(after.head===s.head?'Already up to date.':'Branch updated by fast-forward.'):'Git completed; verified repository state.',oid:after.head,state:after}};
   }catch(e){return resultError(e);}finally{if(dispatched&&b&&!refreshed){try{await options.onChanged(b);}catch{}}operations.delete(input.requestId);running=false;mutating=false;switchingForCreation=false;}
  },
  async cancel(input){const c=operations.get(input.requestId);c?.abort();return {ok:true,value:!!c};}
 };
}
