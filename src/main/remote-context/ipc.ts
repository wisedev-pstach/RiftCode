import type {RemoteContextApi} from '../../shared/remote-context';
interface Registrar {handle(channel:string,handler:(event:unknown,...args:unknown[])=>Promise<unknown>):unknown}
const methods={load:'load','import-connections':'importConnections','add-http-connection':'addHttpConnection','add-azure-cli-connection':'addAzureCliConnection',connect:'connect',authorize:'authorize',fetch:'fetch','set-included':'setIncluded','remove-source':'removeSource','forget-connection':'forgetConnection',cancel:'cancel'} as const;
type Method=typeof methods[keyof typeof methods];
const invalid=():never=>{throw Error('Invalid remote Context request.')};
function record(v:unknown):Record<string,unknown>{if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v)))return invalid();return v as Record<string,unknown>}
function keys(v:Record<string,unknown>,expected:string[]){if(Object.keys(v).length!==expected.length||Object.keys(v).some(k=>!expected.includes(k)))invalid()}
function id(v:unknown){if(typeof v!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(v))invalid()}
function url(v:unknown){if(typeof v!=='string'||!v.length||v.length>4096||/[\x00-\x20\x7f]/.test(v))return invalid();let parsed:URL;try{parsed=new URL(v)}catch{return invalid()}if(parsed.protocol!=='https:'||parsed.username||parsed.password||parsed.hash)invalid()}
export function validateRemoteInput(method:Method,args:unknown[]):Record<string,unknown>{
 if(args.length!==1)invalid();const v=record(args[0]);const expected=['requestId'];
 if(method!=='load'&&method!=='cancel')expected.push('scope');
 if(method==='importConnections')expected.push('provider');
 if(method==='addHttpConnection')expected.push('label','endpoint');
 if(['connect','authorize','fetch','forgetConnection'].includes(method))expected.push('connectionId');
 if(['fetch','setIncluded','removeSource'].includes(method))expected.push('sourceId');
 if(method==='fetch')expected.push('url');if(method==='setIncluded')expected.push('included');keys(v,expected);
 if(typeof v.requestId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(v.requestId))invalid();
 if('scope'in v){const s=record(v.scope);keys(s,['repositoryToken','comparisonToken']);id(s.repositoryToken);id(s.comparisonToken)}
 if('provider'in v&&!['claude','codex','opencode'].includes(v.provider as string))invalid();
 if('connectionId'in v)id(v.connectionId);if('sourceId'in v&&!(method==='fetch'&&v.sourceId===null))id(v.sourceId);
 if('included'in v&&typeof v.included!=='boolean')invalid();
 if('label'in v&&(typeof v.label!=='string'||!v.label.trim()||v.label.length>200||/[\x00-\x1f\x7f]/.test(v.label)))invalid();
 if('endpoint'in v)url(v.endpoint);if('url'in v)url(v.url);return v;
}
/** Closed DTOs and native sender/intent fences precede service acquisition. */
export function registerRemoteContextIpc(ipc:Registrar,getApi:()=>Promise<RemoteContextApi>,assertTrusted:(event:unknown)=>void,epoch:()=>unknown):void{
 for(const [channel,method]of Object.entries(methods))ipc.handle('remote-context:'+channel,async(event,...args)=>{
  assertTrusted(event);const captured=epoch(),input=validateRemoteInput(method,args);
  const check=()=>{assertTrusted(event);if(epoch()!==captured)throw Error('Remote Context workspace changed.')};
  const api=await getApi();check();const invoke=api[method] as (v:Record<string,unknown>)=>Promise<unknown>;const value=await invoke.call(api,input);check();return value;
 });
}
