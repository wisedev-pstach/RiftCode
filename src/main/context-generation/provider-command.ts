import {spawnOwned} from '../remote-context/process-lifecycle';

/** Main-only, bounded transport shared by capability probes and model calls. */
export async function providerCommand(command:string,args:string[],options:{cwd:string;env:NodeJS.ProcessEnv;input:string;timeoutMs:number;outputLimit:number},signal:AbortSignal):Promise<string>{
 if(signal.aborted)throw Error('Generation cancelled');
 const owned=spawnOwned(command,args,{cwd:options.cwd,env:options.env,stdio:['pipe','pipe','pipe']});
 const child=owned.child;
 try{return await new Promise<string>((resolve,reject)=>{
  const chunks:Buffer[]=[];let size=0,errSize=0,settled=false,diagnostic='';
  const finish=(error?:Error)=>{if(settled)return;settled=true;clearTimeout(timer);signal.removeEventListener('abort',abort);void owned.close().then(()=>error?reject(error):resolve(Buffer.concat(chunks).toString('utf8')),()=>reject(Error('Could not stop context generator')));};
  const abort=()=>finish(Error('Generation cancelled'));
  const timer=setTimeout(()=>finish(Error('Generation timed out')),options.timeoutMs);
  signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
  child.stdout!.on('data',(data:Buffer)=>{size+=data.length;if(size>options.outputLimit)finish(Error('Generation output exceeds limit'));else chunks.push(data);});
  child.stderr!.on('data',(data:Buffer)=>{errSize+=data.length;if(errSize>32000)finish(Error('Generation diagnostic output exceeds limit'));else {diagnostic+=data.toString('utf8');if(/permission requested|auto-rejecting|approval required|requires approval|permission denied/i.test(diagnostic))finish(Error('Context generation requires approval; action needed in the provider CLI. Nothing was accepted.'));}});
  child.stdin!.on('error',()=>{});
  child.once('error',()=>finish(Error('Could not start context generator; check the native CLI executable')));
  // exit, unlike close, cannot be held hostage by inherited descendant pipes.
  child.once('exit',code=>{if(code!==0)finish(Error('Context generator failed; last accepted context unchanged'));else void owned.close().then(()=>finish());});
  child.stdin!.end(options.input);
 });}finally{await owned.close();}
}
