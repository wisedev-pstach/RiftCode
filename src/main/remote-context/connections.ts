import path from 'node:path';
import {parse as parseJson} from 'jsonc-parser';
import {parse as parseToml} from 'smol-toml';
import type {ContextProvider,RemoteConnection} from '../../shared/remote-context';
import {assertDepth,boundedFile,fault,fingerprint} from './driver-io';
export interface SavedConnection {id:string;label:string;provider:ContextProvider|null;kind:'stdio'|'https'|'azure-cli';file?:string;key?:string;hash?:string;endpoint?:string;identity?:string}
export interface ServerConfig {kind:'stdio'|'https';command?:string;args?:string[];env?:Record<string,string>;cwd?:string;endpoint?:string;headers?:Record<string,string>}
export function endpoint(value:string):URL {
 let u:URL;try{u=new URL(value);}catch{throw fault('invalid');}
 if(u.protocol!=='https:'||u.username||u.password||u.hash||u.search||value.length>2048||/[\s\\]/.test(value))throw fault('invalid');return u;
}
function record(v:unknown):v is Record<string,any>{return !!v&&typeof v==='object'&&!Array.isArray(v);}
export function savedConnections(value:unknown):SavedConnection[]{
 if(!Array.isArray(value)||value.length>64)throw fault('invalid');const ids=new Set<string>();
 for(const c of value){
  if(!record(c)||Object.keys(c).some(k=>!['id','label','provider','kind','file','key','hash','endpoint'].includes(k))||typeof c.id!=='string'||!/^\w{8}-\w{4}-\w{4}-\w{4}-\w{12}$/.test(c.id)||ids.has(c.id)||typeof c.label!=='string'||!c.label.trim()||c.label.length>100||/[\x00-\x1f]/.test(c.label)||!['stdio','https','azure-cli'].includes(c.kind)||![null,'claude','codex','opencode'].includes(c.provider))throw fault('invalid');
  ids.add(c.id);
  if(c.file!==undefined){if(typeof c.file!=='string'||!path.isAbsolute(c.file)||c.file.length>4096||typeof c.key!=='string'||c.key.length>100||!c.provider||typeof c.hash!=='string'||!/^[a-f0-9]{64}$/.test(c.hash))throw fault('invalid');}
  else if(c.key!==undefined||c.hash!==undefined||c.kind==='stdio')throw fault('invalid');
  if(c.kind==='https'){if(typeof c.endpoint!=='string')throw fault('invalid');endpoint(c.endpoint);}else if(c.endpoint!==undefined)throw fault('invalid');
 }
 return value;
}
export async function selectedServers(file:string,provider:ContextProvider):Promise<{hash:string;servers:Record<string,ServerConfig>}>{
 const text=await boundedFile(file);let data:any;
 try{if(provider==='codex')data=parseToml(text);else {const errors:any[]=[];data=parseJson(text,errors,{allowTrailingComma:true});if(errors.length)throw fault('invalid');}}catch{throw fault('invalid');}
 assertDepth(data);let map:any;
 if(provider==='claude')map=data.mcpServers; // no project traversal: select that project's .mcp.json explicitly
 else if(provider==='codex')map=data.mcp_servers;
 else map=data.mcp?.servers??data.mcp;
 if(!record(map)||Object.keys(map).length>64)throw fault('unsupported','Select a config with a top-level MCP server map. Project entries are not traversed.');
 const servers:Record<string,ServerConfig>=Object.create(null);
 for(const [key,c] of Object.entries(map)){
 if(!record(c)||c.disabled===true||c.enabled===false||key.length>100)continue;
 let config:ServerConfig;
 const url=c.url;
 if(typeof url==='string'){
 if(c.type&&!['http','sse','remote','streamable-http'].includes(c.type))continue;
 endpoint(url);config={kind:'https',endpoint:url,headers:c.headers??c.http_headers};
 if(provider==='codex'&&c.bearer_token_env_var!==undefined){const name=c.bearer_token_env_var;if(typeof name!=='string'||!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name))throw fault('invalid');const token=process.env[name];if(!token||token.length>16384||/[\r\n]/.test(token))throw fault('auth-required','Configured environment credential is unavailable. No provider credential cache was read.');config.headers={...config.headers,Authorization:`Bearer ${token}`};}
 }else{
 let command=c.command,args=c.args;
 if(provider==='opencode'&&Array.isArray(command)){[command,...args]=command;}
 if(typeof command!=='string'||!command||command.length>4096||c.type&&!['stdio','local'].includes(c.type))continue;
 if(args!==undefined&&(!Array.isArray(args)||args.length>128||args.some((a:unknown)=>typeof a!=='string'||a.length>8192)))throw fault('invalid');
 config={kind:'stdio',command,args:args??[],env:c.env??c.environment,cwd:c.cwd};
 }
 for(const map of [config.env,config.headers])if(map!==undefined&&(!record(map)||Object.keys(map).length>128||Object.values(map).some(v=>typeof v!=='string'||v.length>16384)))throw fault('invalid');
 if(config.cwd!==undefined&&typeof config.cwd!=='string')throw fault('invalid');
 servers[key]=config;
 }
 return {hash:fingerprint(text+'\n'+JSON.stringify(servers)),servers};
}
export function assertAzureOrganization(c:ServerConfig,org:string):void {
 let approved:string|undefined;
 if(c.kind==='https'){
  const u=new URL(c.endpoint!);if(u.hostname==='mcp.dev.azure.com'&&/^\/[-A-Za-z0-9_.]+\/?$/.test(u.pathname))approved=u.pathname.split('/')[1];
 }else{
  // Official local server takes its organization as the first positional package argument.
  const command=c.command?.split(/[\\/]/).pop();
  if(command==='npx'||command==='npx.exe'){
   const args=c.args??[],i=args.findIndex(a=>/^@azure-devops\/mcp(?:@\d+\.\d+\.\d+)?$/.test(a));
   if(i>=0&&/^[-A-Za-z0-9_.]+$/.test(args[i+1]??''))approved=args[i+1];
  }
 }
 if(!approved||approved.toLowerCase()!==org.toLowerCase())throw fault('unsupported','Requested organization does not match an approved official Azure MCP connection. Use its organization endpoint, official local configuration, or Azure CLI fallback.');
}
export function connectionDto(c:SavedConnection,status:RemoteConnection['status']='disconnected',detail?:string):RemoteConnection {
 // Config keys and command/args are not safe labels: secrets can occur anywhere in a config.
 return {id:c.id,label:c.label,originProvider:c.provider,transport:c.kind,status,endpointOrigin:c.endpoint?new URL(c.endpoint).origin:null,detail:detail??(c.kind==='azure-cli'?'Uses existing Azure CLI login; no automatic az login.':'Explicit Connect starts trusted server code or contacts the endpoint. Tool gates do not sandbox server code.')};
}
