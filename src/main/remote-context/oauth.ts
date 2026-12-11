import {auth,type OAuthClientProvider,type OAuthDiscoveryState} from '@modelcontextprotocol/client';
import {createServer} from 'node:http';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {unlink} from 'node:fs/promises';
import path from 'node:path';
import type {RemoteDriverOptions} from './driver-api';
import {boundedFile,fault,privateWrite,assertDepth} from './driver-io';
import {guardedFetch} from './transport';
import {endpoint as validatedEndpoint} from './connections';

/** A Rift-owned registration/token store only. Never reads a provider credential cache. */
export async function oauthOwner(id:string,options:RemoteDriverOptions,resource?:string){
 const file=path.join(options.userData,`remote-context-oauth-${id}.json`);
 let binding=resource?validatedEndpoint(resource).href:undefined;let credentials:any={},revoked=false;
 const active=()=>{if(revoked)throw fault('auth-required','This authorization owner has been revoked.');};
 if(options.secretBox.available())try{const envelope=JSON.parse(await boundedFile(file,128*1024));credentials=JSON.parse(options.secretBox.decrypt(Buffer.from(envelope.encrypted,'base64')));assertDepth(credentials);if(!binding||credentials.resource!==binding)credentials={};}catch(e){if((e as any).code!=='ENOENT')throw fault('auth-required','Saved authorization could not be unlocked. Authorize again.');}
 const persist=async()=>{active();if(options.secretBox.available())await privateWrite(file,JSON.stringify({encrypted:options.secretBox.encrypt(JSON.stringify({...credentials,resource:binding})).toString('base64')}));};
 let redirect='',state='',verifier='',discovery:OAuthDiscoveryState|undefined;
 let onRedirect:(url:URL)=>Promise<void>=async()=>{throw fault('auth-required');};
 const provider:OAuthClientProvider={
  get redirectUrl(){return redirect||undefined;},
  get clientMetadata(){return {client_name:'RiftCode Context',redirect_uris:redirect?[redirect]:[],grant_types:['authorization_code','refresh_token'],response_types:['code'],token_endpoint_auth_method:'none'};},
  state:()=>state,clientInformation:()=>credentials.client,
  saveClientInformation:async(value)=>{active();credentials.client=value;await persist();},
  tokens:()=>credentials.tokens,saveTokens:async(value)=>{active();credentials.tokens=value;await persist();},
  saveCodeVerifier:value=>{active();verifier=value;},codeVerifier:()=>verifier,
  saveDiscoveryState:value=>{active();discovery=value;},discoveryState:()=>discovery,
  redirectToAuthorization: url => onRedirect(url),
  invalidateCredentials:async(scope)=>{active();if(scope==='all')credentials={};else if(scope==='tokens')delete credentials.tokens;else if(scope==='client')delete credentials.client;else if(scope==='verifier')verifier='';else discovery=undefined;await persist();}
 };
 return {provider,async forget(){revoked=true;credentials={};discovery=undefined;verifier='';state='';await unlink(file).catch(e=>{if(e.code!=='ENOENT')throw e;});},async authorize(endpoint:string,signal:AbortSignal,check:()=>void,network:typeof fetch=fetch){
  active();const canonical=validatedEndpoint(endpoint).href;if(binding&&binding!==canonical)throw fault('unsupported','Authorization resource does not match this owner.');binding=canonical;
  const origin=new URL(canonical).origin;
  // Unknown cross-origin issuers fail closed. Atlassian's documented browser issuer is explicitly supported.
  const extra=new Set(origin==='https://mcp.atlassian.com'?['https://auth.atlassian.com']:[]);
  const allowed=(url:URL)=>{if(url.protocol!=='https:'||url.username||url.password||!([origin,...extra].includes(url.origin)))throw fault('unsupported','Authorization issuer is not supported for this connection.');};
  const fetchFn=guardedFetch(new URL(endpoint),signal,check,extra,network,true);
  let resolve!:(params:URLSearchParams)=>void,reject!:(error:Error)=>void;
  const callback=new Promise<URLSearchParams>((yes,no)=>{resolve=yes;reject=no;});void callback.catch(()=>{});
  state=randomBytes(32).toString('base64url');
  const server=createServer((req,res)=>{
   try{
    // URLSearchParams tolerates bad escapes; the callback must not.
    decodeURIComponent(req.url??'');
    const url=new URL(req.url??'/','http://127.0.0.1'),received=url.searchParams.get('state')??'';
    const actual=Buffer.from(received,'utf8'),expected=Buffer.from(state,'utf8');
    if(req.method!=='GET'||url.pathname!=='/callback'||!/^[A-Za-z0-9_-]{43}$/.test(received)||actual.length!==expected.length||!timingSafeEqual(actual,expected)||url.searchParams.getAll('code').length!==1||!url.searchParams.get('code')||url.searchParams.getAll('state').length!==1)throw fault('invalid');
    res.setHeader('content-type','text/plain');res.setHeader('cache-control','no-store');res.end('Authorization received. You may close this window.');resolve(url.searchParams);
   }catch{res.writeHead(400);res.end('Invalid authorization callback.');}
  });
  const abort=()=>reject(fault('cancelled'));signal.addEventListener('abort',abort,{once:true});
  try{
   await new Promise<void>((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes);});check();
   redirect=`http://127.0.0.1:${(server.address() as any).port}/callback`;
   // A dynamic loopback port requires a registration for this exact redirect URI.
   if(credentials.client&&!credentials.client.redirect_uris?.includes(redirect))delete credentials.client;
   onRedirect=async url=>{check();allowed(url);await options.openAuthorization(url.href);check();};
   const result=await auth(provider,{serverUrl:endpoint,fetchFn});check();
   if(result==='REDIRECT'){const params=await callback;check();if(await auth(provider,{serverUrl:endpoint,authorizationCode:params.get('code')!,iss:params.get('iss')??undefined,fetchFn})!=='AUTHORIZED')throw fault('auth-required');}
   check();
  }finally{signal.removeEventListener('abort',abort);verifier='';state='';onRedirect=async()=>{throw fault('auth-required');};await new Promise<void>(r=>server.close(()=>r()));}
 }};
}
