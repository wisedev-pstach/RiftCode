import type {GitWorkspaceApi,GitAction} from '../../shared/git-workspace';
function record(value:unknown,keys:string[]):asserts value is Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==keys.length||Object.keys(value).some(key=>!keys.includes(key)))throw Error('Invalid Git fields.');}
function text(value:unknown,max=256):asserts value is string {if(typeof value!=='string'||!value||value.length>max||/[\x00-\x1f\x7f]/.test(value))throw Error('Invalid Git identifier.');}
export function literalGitPath(value:unknown):asserts value is string {
 text(value,4096);if(value.includes('\\')||value.startsWith('/')||/^[a-z]:/i.test(value)||value.split('/').some(p=>!p||p==='.'||p==='..'||p.toLowerCase()==='.git'))throw Error('Invalid literal repository path.');
}
export function validateGitRequest(method:'load'|'execute'|'cancel',value:unknown):void {
 record(value,method==='execute'?['requestId','scope','stateToken','action']:['requestId']);text(value.requestId,100);
 if(method!=='execute')return;
 record(value.scope,['repositoryToken','comparisonToken']);text(value.scope.repositoryToken);text(value.scope.comparisonToken);text(value.stateToken);
 const a=value.action;if(!a||typeof a!=='object')throw Error('Invalid Git action.');
 switch((a as GitAction).kind){
  case 'checkout':case 'merge':record(a,['kind','branchId']);text(a.branchId);break;
  case 'creation-checkout-master':record(a,['kind','discardChanges']);if(typeof a.discardChanges!=='boolean')throw Error('Explicit confirmation of uncommitted changes is required.');break;
  case 'fetch':record(a,['kind','remoteId']);text(a.remoteId);break;
  case 'pull':case 'push':record(a,['kind']);break;
  case 'commit':record(a,['kind','paths','message']);if(!Array.isArray(a.paths)||!a.paths.length||a.paths.length>100||new Set(a.paths).size!==a.paths.length)throw Error('Invalid selected paths.');a.paths.forEach(literalGitPath);if(typeof a.message!=='string'||!a.message.trim()||a.message.length>10000||a.message.includes('\0'))throw Error('Invalid commit message.');break;
  default:throw Error('Invalid Git action.');
 }
}
export function registerGitWorkspaceIpc(ipc:{handle(channel:string,handler:(event:unknown,...args:unknown[])=>Promise<unknown>):unknown},getApi:()=>Promise<GitWorkspaceApi>,authorize:(event:unknown)=>()=>void):void {
 for(const method of ['load','execute','cancel']as const)ipc.handle(`git-workspace:${method}`,async(event,...args)=>{
  const check=authorize(event);if(args.length!==1)throw Error('Expected exactly one Git request.');validateGitRequest(method,args[0]);check();
  const api=await getApi();check();const result=await (api[method] as (input:any)=>Promise<unknown>)(args[0]);
  try{check();}catch{throw Error('Git scope changed; dispatched operation may have completed. Refresh before retrying.');}return result;
 });
}
