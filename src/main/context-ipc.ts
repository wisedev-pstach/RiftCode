import type {ContextApi} from '../shared/context-workspace';
import {logInfo} from './logging';

type Event=unknown;
interface IpcRegistrar {handle(channel:string,handler:(event:Event,...args:unknown[])=>Promise<unknown>):unknown}
const METHODS={discover:'discover',briefing:'briefing',file:'file',document:'document','choose-reference':'chooseReference','forget-reference':'forgetReference',refresh:'refresh',cancel:'cancel'} as const;
type Method=typeof METHODS[keyof typeof METHODS];
const invalid=():never=>{throw new Error('Invalid Context workspace request.');};
function record(value:unknown):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value))return invalid();
 const prototype=Object.getPrototypeOf(value);
 if(prototype!==Object.prototype&&prototype!==null)return invalid();
 return value as Record<string,unknown>;
}
function keys(value:Record<string,unknown>,expected:string[]):void{
 const actual=Object.keys(value);
 if(actual.length!==expected.length||actual.some(key=>!expected.includes(key)))invalid();
}
function id(value:unknown):void {if(typeof value!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(value))invalid();}
function requestId(value:unknown):void {if(typeof value!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(value))invalid();}
function validate(method:Method,args:unknown[]):Record<string,unknown>{
 if(args.length!==1)invalid();const value=record(args[0]);
 const expected=['requestId'];
 if(method!=='discover'&&method!=='cancel')expected.push('scope');
 if(method==='briefing'||method==='file')expected.push('featureId');
 if(method==='file')expected.push('path');
 if(method==='document')expected.push('documentId');
 if(method==='chooseReference')expected.push('kind');
 if(method==='forgetReference')expected.push('referenceId');
 keys(value,expected);requestId(value.requestId);
 if('scope' in value){const scope=record(value.scope);keys(scope,['repositoryToken','comparisonToken']);id(scope.repositoryToken);id(scope.comparisonToken);}
 if('featureId' in value&&value.featureId!==null)id(value.featureId);
 if('documentId' in value)id(value.documentId);
 if('referenceId' in value)id(value.referenceId);
 if('kind' in value&&value.kind!=='file'&&value.kind!=='directory')invalid();
 if('path' in value){
  const path=value.path;
  if(typeof path!=='string'||path.length===0||path.length>4096||/[\\\x00-\x1f\x7f]/.test(path)||path.startsWith('/')||/^[a-z]:/i.test(path)||path.split('/').some(part=>!part||part==='.'||part==='..'||part.toLowerCase()==='.git'))invalid();
 }
 return value;
}
/** Names which parts of the workspace epoch moved, for the diagnostic log only. */
function epochDifference(before:unknown,after:unknown):string{
 try{const a=JSON.parse(String(before)),b=JSON.parse(String(after));if(!Array.isArray(a)||!Array.isArray(b))return 'epoch replaced';
  return a.map((value,index)=>value===b[index]?null:`#${index} ${JSON.stringify(value)} -> ${JSON.stringify(b[index])}`).filter(Boolean).join(', ')||'epoch replaced';
 }catch{return 'epoch replaced';}
}
/** Validate, authorize and fence both acquisition and actual pending work. */
export function registerContextWorkspaceIpc(ipc:IpcRegistrar,getApi:()=>Promise<ContextApi>,assertTrusted:(event:Event)=>void,epoch:()=>unknown=()=>undefined):void{
 for(const [channel,method] of Object.entries(METHODS)){
  ipc.handle('context-workspace:'+channel,async(event,...args)=>{
   assertTrusted(event);const captured=epoch();const input=validate(method,args);
   // A workspace change is an expected outcome, not a fault: report it as a stale result so the
   // renderer can retry quietly. Sender checks still reject, and no stale value is ever returned.
   const stale=():boolean=>{assertTrusted(event);const now=epoch();if(now===captured)return false;logInfo('context-workspace:'+channel+' overtaken by a workspace change: '+epochDifference(captured,now));return true;};
   const changed={ok:false,requestId:input.requestId,code:'stale',message:'Context workspace changed during the request.'};
   const api=await getApi();if(stale())return changed;
   // The closed method table and validator narrow the transport DTO together.
   const invoke=api[method] as (input:Record<string,unknown>)=>Promise<unknown>;
   const result=await invoke.call(api,input);return stale()?changed:result;
  });
 }
}
