import {spawnOwned} from './process-lifecycle';
import {lstat,access} from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {fault} from './driver-io';
import {normalize} from './normalize';
import {parseSource,type Source} from './read-plan';
import {guardedFetch} from './transport';
import {findAz,windowsCommand} from '../devops/azure';

async function executable(testExecutable?:string):Promise<string>{
 // Windows installs the Azure CLI as az.cmd (no az.exe): findAz also checks its default install folder.
 const windows=process.platform==='win32'&&!testExecutable?await findAz():null;
 const candidates=testExecutable?[testExecutable]:[...(windows?[windows]:[]),...(process.env.PATH??'').split(path.delimiter).filter(p=>path.isAbsolute(p)).map(p=>path.join(p,process.platform==='win32'?'az.exe':'az'))];
 for(const candidate of candidates)try{if(!path.isAbsolute(candidate))continue;const s=await lstat(candidate);if(!s.isFile()&&!s.isSymbolicLink())continue;await access(candidate,constants.X_OK);return candidate;}catch{}
 throw fault('unavailable','Azure CLI executable unavailable. Install Azure CLI and sign in explicitly outside Rift.');
}
export async function azureToken(signal:AbortSignal,check:()=>void,testExecutable?:string):Promise<string>{
 const command=await executable(testExecutable);check();
 const text=await new Promise<string>((resolve,reject)=>{
  if(signal.aborted){reject(fault('auth-required'));return;}
  const args=['account','get-access-token','--resource','499b84ac-1321-427f-aa17-267ca6975798','--output','json','--only-show-errors'];
  const viaCmd=process.platform==='win32'&&/\.(cmd|bat)$/i.test(command);
  const launch=viaCmd?windowsCommand(command,args):{file:command,args};
  const owned=spawnOwned(launch.file,launch.args,{stdio:['ignore','pipe','pipe'],windowsVerbatimArguments:viaCmd});
  const child=owned.child;
  let bytes=0,errBytes=0,done=false;const chunks:Buffer[]=[];let drain:ReturnType<typeof setTimeout>|undefined;
  const finish=(success=false)=>{
   if(done)return;done=true;clearTimeout(timer);clearTimeout(drain);signal.removeEventListener('abort',abort);
   // Reject immediately, independently of exit/close and inherited pipe holders.
   // Teardown owns its own bounded deadline and consumes all child errors.
   void owned.close();
   if(success)resolve(Buffer.concat(chunks).toString('utf8'));
   else reject(fault('auth-required','Azure CLI token unavailable. Sign in explicitly outside Rift; no login was started.'));
  };
  const abort=()=>finish();signal.addEventListener('abort',abort,{once:true});
  const timer=setTimeout(abort,15000);timer.unref();
  child.stdout!.on('data',(b:Buffer)=>{if(done)return;bytes+=b.length;if(bytes>64*1024)finish();else chunks.push(b);});
  child.stderr!.on('data',(b:Buffer)=>{if(done)return;errBytes+=b.length;if(errBytes>64*1024)finish();});
  child.stdout!.on('error',abort);child.stderr!.on('error',abort);child.on('error',abort);
  child.once('exit',code=>{if(done)return;if(code!==0)finish();else drain=setTimeout(()=>finish(true),50);});
  child.once('close',code=>finish(code===0));
  if(signal.aborted)abort();
 });check();let data:any;try{data=JSON.parse(text);}catch{throw fault('auth-required');}
 if(typeof data.accessToken!=='string'||!data.accessToken||data.accessToken.length>32768||/[\r\n]/.test(data.accessToken))throw fault('auth-required');return data.accessToken;
}
export function azureReadUrl(source:Source):URL{
 if(source.family!=='azure-devops')throw fault('unsupported');
 const e=encodeURIComponent,base=`https://dev.azure.com/${e(source.org!)}/${e(source.project!)}/_apis/`;
 let url:URL;
 if(source.kind==='workitem')url=new URL(base+`wit/workitems/${source.id}`);
 else if(source.kind==='wiki'){url=new URL(base+`wiki/wikis/${e(source.wiki!)}/pages${source.id?'/'+source.id:''}`);url.searchParams.set('includeContent','true');if(!source.id)url.searchParams.set('path',source.pagePath!);}
 else throw fault('unsupported');
 url.searchParams.set('api-version','7.1');return url;
}
export async function azureRead(value:string,signal:AbortSignal,check:()=>void,network:typeof fetch=fetch,testExecutable?:string){
 const source=parseSource(value),url=azureReadUrl(source);check();const token=await azureToken(signal,check,testExecutable);
 const response=await guardedFetch(url,signal,check,new Set(),network)(url,{method:'GET',headers:{Authorization:`Bearer ${token}`,Accept:'application/json'}});check();if(!response.ok)throw fault('unavailable','Azure DevOps read failed.');const d=await response.json();check();return normalize({content:[],structuredContent:d},source);
}
