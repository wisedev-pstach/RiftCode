import {spawn} from 'node:child_process';
import {join} from 'node:path';
export class GitFailure extends Error {constructor(public code:'failed'|'cancelled'|'timeout'|'unsupported',message:string){super(message);}}
/** One owned process group per command; never shell-interpolate repository data. */
export function runGit(root:string,args:string[],signal?:AbortSignal,timeout=30_000):Promise<string>{
 return new Promise((resolve,reject)=>{
  if(signal?.aborted){reject(new GitFailure('cancelled','Cancelled before dispatch.'));return;}
  const env={...process.env};for(const key of Object.keys(env))if(key.startsWith('GIT_'))delete env[key];
  Object.assign(env,{GIT_OPTIONAL_LOCKS:'0',GIT_TERMINAL_PROMPT:'0',GIT_LITERAL_PATHSPECS:'1'});
  const child=spawn('git',['-c','core.fsmonitor=false',...args],{cwd:root,env,shell:false,windowsHide:true,detached:process.platform!=='win32',stdio:['ignore','pipe','pipe']});
  let out='',bytes=0,done=false,stopping=false;let drain:NodeJS.Timeout|undefined;
  const stop=()=>{
   if(stopping)return;stopping=true;
   if(process.platform==='win32'){
    if(child.pid&&child.exitCode===null)spawn(join(process.env.SystemRoot||'C:\\Windows','System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{shell:false,windowsHide:true,stdio:'ignore'}).on('error',()=>{});
   }else if(child.pid){try{process.kill(-child.pid,'SIGKILL');}catch{}}
   child.stdout.destroy();child.stderr.destroy();
  };
  const finish=(error?:Error)=>{if(done)return;done=true;clearTimeout(timer);if(drain)clearTimeout(drain);signal?.removeEventListener('abort',abort);if(error)reject(error);else resolve(out);};
  const abort=()=>{stop();finish(new GitFailure('cancelled','Cancelled; dispatched Git may have changed repository or remote. Refresh before retrying.'));};
  const timer=setTimeout(()=>{stop();finish(new GitFailure('timeout','Git timed out; outcome may have changed. Refresh before retrying.'));},timeout);
  signal?.addEventListener('abort',abort,{once:true});
  child.stdout.on('data',(chunk:Buffer)=>{bytes+=chunk.length;if(bytes>4*1024*1024){stop();finish(new GitFailure('unsupported','Git output exceeds safe limit.'));}else out+=chunk.toString('utf8');});
  child.stderr.on('data',(chunk:Buffer)=>{bytes+=chunk.length;if(bytes>4*1024*1024){stop();finish(new GitFailure('unsupported','Git output exceeds safe limit.'));}});
  child.once('error',()=>finish(new GitFailure('failed','Git could not start.')));
  child.once('exit',code=>{drain=setTimeout(()=>{stop();finish(new GitFailure('timeout','Git descendants did not close output; outcome unknown.'));},1000);if(code!==0) {stop();finish(new GitFailure('failed','Git rejected the operation. Inspect Git in your CLI; no automatic retry or rollback was attempted.'));}});
  child.once('close',code=>finish(code===0?undefined:new GitFailure('failed','Git rejected the operation; refresh before retrying.')));
 });
}
