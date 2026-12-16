import {spawnOwned} from '../remote-context/process-lifecycle';
import {cliEvents,CodexRateLimitError,isCodexRateLimit} from './rate-limit';

/** Main-only, bounded transport shared by capability probes and model calls. */
export async function providerCommand(command:string,args:string[],options:{cwd:string;env:NodeJS.ProcessEnv;input:string;timeoutMs:number;phase?:string;onStarted?:()=>void;outputLimit:number;codexAnalysis?:boolean},signal:AbortSignal):Promise<string>{
 if(signal.aborted)throw Error('Generation cancelled');
 const owned=spawnOwned(command,args,{cwd:options.cwd,env:options.env,stdio:['pipe','pipe','pipe']});
 const child=owned.child;
 try{return await new Promise<string>((resolve,reject)=>{
  const chunks:Buffer[]=[];let size=0,errSize=0,settled=false,diagnostic='';
  const finish=(error?:Error)=>{if(settled)return;settled=true;clearTimeout(timer);signal.removeEventListener('abort',abort);void owned.close().then(()=>error?reject(error):resolve(Buffer.concat(chunks).toString('utf8')),()=>reject(Error('Could not stop context generator')));};
  const abort=()=>finish(Error('Generation cancelled'));
  const timer=setTimeout(()=>finish(Error(`Context analysis timed out during ${options.phase??'CLI operation'} after ${options.timeoutMs} ms. The CLI was stopped; last saved context is unchanged. Provider delay or a stalled CLI may be responsible. Retry explicitly or check the provider CLI; no automatic retry was made.`)),options.timeoutMs);
  signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
  child.stdout!.on('data',(data:Buffer)=>{size+=data.length;if(size>options.outputLimit)finish(Error('Generation output exceeds limit'));else chunks.push(data);});
  child.stderr!.on('data',(data:Buffer)=>{errSize+=data.length;if(errSize>32000)finish(Error('Generation diagnostic output exceeds limit'));else {diagnostic+=data.toString('utf8');if(/permission requested|auto-rejecting|approval required|requires approval|permission denied/i.test(diagnostic))finish(Error('Context generation requires approval; action needed in the provider CLI. Nothing was accepted.'));}});
  // The final JSON result can still be in the pipe when the process exits: wait briefly for the end of output.
  const afterOutput=(next:()=>void)=>{if(child.stdout!.readableEnded){next();return;}const stream=child.stdout!;
   const complete=()=>{clearTimeout(deadline);stream.removeListener('end',complete);next();};
   const deadline=setTimeout(complete,500);
   stream.once('end',complete);};
  child.stdin!.on('error',()=>{});
  child.once('error',()=>finish(Error('Could not start context generator; check the native CLI executable')));
  // exit, unlike close, cannot be held hostage by inherited descendant pipes.
  child.once('exit',code=>{if(code!==0)afterOutput(()=>{
   const stdout=Buffer.concat(chunks).toString('utf8');
   if(options.codexAnalysis&&isCodexRateLimit(cliEvents(stdout),diagnostic)){finish(new CodexRateLimitError());return;}
   finish(Error(failureReason(stdout)??(/not logged in|authentication|login required|please log in|invalid api key|unauthorized/i.test(diagnostic)?'CLI sign-in is required. Open this provider in a terminal, sign in, then retry Analyse. Rift does not read your credentials.':'Context generator failed. Check this provider CLI installation and account access, then retry Analyse; last saved context is unchanged')));
  });else afterOutput(()=>finish());});
  child.once('spawn',()=>options.onStarted?.());
  child.stdin!.end(options.input);
 });}finally{await owned.close();}
}

/** A readable reason from a provider's JSON result when the CLI exits with an error (never provider text). */
function failureReason(stdout:string):string|null{
 let result:any=null;try{result=JSON.parse(stdout.trim().split(/\r?\n/).filter(Boolean).at(-1)??'');}catch{return null;}
 const subtype=typeof result?.subtype==='string'?result.subtype:'';
 if(subtype==='error_max_turns')return 'The agent ran out of steps before finishing the analysis. Retry Analyse, or add sources that point it at the important parts; last saved context is unchanged.';
 if(subtype==='error_during_execution')return 'The provider CLI reported an error while running the analysis. Retry Analyse; last saved context is unchanged.';
 if(/^error_/.test(subtype))return `The provider CLI stopped (${subtype.replace(/[^a-z_]/g,'')}). Retry Analyse; last saved context is unchanged.`;
 return null;
}
