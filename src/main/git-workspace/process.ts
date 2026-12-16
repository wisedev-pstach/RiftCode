import {spawn} from 'node:child_process';
import {join} from 'node:path';
export class GitFailure extends Error {constructor(public code:'failed'|'cancelled'|'timeout'|'unsupported',message:string){super(message);}}
/** Closed classifications only: never return paths, remote/auth or hook output. */
function rejectionMessage(stderr:string):string {
 const recovery=' Refresh before retrying. No automatic retry or rollback was attempted.';
 if(/^fatal: '[^\r\n]+' is already (?:checked out|used by worktree) at '[^\r\n]+'\r?$/m.test(stderr))return 'Git rejected checkout: the target branch is already checked out in another worktree. Run git worktree list in your CLI; use that worktree, or explicitly switch it to a different branch first.'+recovery;
 if(/^error: (?:Untracked working tree file .* would be overwritten|The following untracked working tree files would be overwritten)/mi.test(stderr))return 'A local file would be overwritten by checkout. Move the conflicting file out of the worktree and try again.'+recovery;
 if(/^fatal: Unable to create '[^\r\n]+\.lock': File exists\.?\r?$/m.test(stderr))return 'Git rejected the operation: a repository lock file already exists. Check for another Git process in your CLI. Do not delete a lock owned by another process.'+recovery;
 if(/Not possible to fast-forward|diverging branches/i.test(stderr))return 'The branches have diverged. Review the history and resolve it in your Git client.'+recovery;
 if(/Authentication failed|could not read Username|terminal prompts disabled|Permission denied \(publickey/i.test(stderr))return 'Git could not authenticate. Check your credential manager or SSH key for this remote.'+recovery;
 if(/Could not resolve host|Failed to connect to|Connection timed out/i.test(stderr))return 'Git could not reach the remote. Check the network and VPN.'+recovery;
 if(/unable to unlink old|unable to create file|cannot stat .*Permission denied/i.test(stderr))return 'Git could not update a local file. Check permissions and close apps holding files open.'+recovery;
 if(/couldn.t find remote ref/i.test(stderr))return 'The configured upstream branch was not found. Check the tracking branch.'+recovery;
 return 'Git rejected the operation. Inspect Git in your CLI for the exact cause; unclassified diagnostic output is not displayed.'+recovery;
}
/** One owned process group per command; never shell-interpolate repository data. */
/** extraEnv is applied after GIT_* is stripped, for one-shot per-command config such as an auth header. */
export function runGit(root:string,args:string[],signal?:AbortSignal,timeout=30_000,extraEnv?:Record<string,string>):Promise<string>{
 return new Promise((resolve,reject)=>{
  if(signal?.aborted){reject(new GitFailure('cancelled','Cancelled before dispatch.'));return;}
  const env={...process.env};for(const key of Object.keys(env))if(/^GIT_/i.test(key))delete env[key];
  Object.assign(env,{GIT_OPTIONAL_LOCKS:'0',GIT_TERMINAL_PROMPT:'0',GIT_LITERAL_PATHSPECS:'1',LC_ALL:'C'},extraEnv??{});
  const child=spawn('git',['-c','core.fsmonitor=false',...args],{cwd:root,env,shell:false,windowsHide:true,detached:process.platform!=='win32',stdio:['ignore','pipe','pipe']});
  const chunks:Buffer[]=[];let bytes=0,done=false,stopping=false;let drain:NodeJS.Timeout|undefined;
  const diagnostic=Buffer.alloc(16*1024);let diagnosticBytes=0;
  const stop=()=>{
   if(stopping)return;stopping=true;
   if(process.platform==='win32'){
    if(child.pid&&child.exitCode===null)spawn(join(process.env.SystemRoot||'C:\\Windows','System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{shell:false,windowsHide:true,stdio:'ignore'}).on('error',()=>{});
   }else if(child.pid){try{process.kill(-child.pid,'SIGKILL');}catch{}}
   child.stdout.destroy();child.stderr.destroy();
  };
  const finish=(error?:Error)=>{if(done)return;done=true;clearTimeout(timer);if(drain)clearTimeout(drain);signal?.removeEventListener('abort',abort);if(error)reject(error);else resolve(Buffer.concat(chunks).toString('utf8'));};
  const abort=()=>{stop();finish(new GitFailure('cancelled','Cancelled; dispatched Git may have changed repository or remote. Refresh before retrying.'));};
  const timer=setTimeout(()=>{stop();finish(new GitFailure('timeout','Git timed out; outcome may have changed. Refresh before retrying.'));},timeout);
  signal?.addEventListener('abort',abort,{once:true});
  child.stdout.on('data',(chunk:Buffer)=>{bytes+=chunk.length;if(bytes>4*1024*1024){stop();finish(new GitFailure('unsupported','Git output exceeds safe limit.'));}else chunks.push(chunk);});
  child.stderr.on('data',(chunk:Buffer)=>{bytes+=chunk.length;if(bytes>4*1024*1024){stop();finish(new GitFailure('unsupported','Git output exceeds safe limit.'));}else diagnosticBytes+=chunk.copy(diagnostic,diagnosticBytes,0,diagnostic.length-diagnosticBytes);});
  child.once('error',()=>finish(new GitFailure('failed','Git could not start.')));
  // Wait for stderr to close before classifying; descendants still have a bounded drain.
  child.once('exit',()=>{if(done)return;drain=setTimeout(()=>{stop();finish(new GitFailure('timeout','Git descendants did not close output; outcome unknown.'));},1000);});
  child.once('close',code=>{if(code!==0)stop();finish(code===0?undefined:new GitFailure('failed',rejectionMessage(diagnostic.subarray(0,diagnosticBytes).toString('utf8'))));});
 });
}
