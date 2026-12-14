import {Client,StreamableHTTPClientTransport,ReadBuffer,serializeMessage,type JSONRPCMessage,type Tool,type Transport,type OAuthClientProvider} from '@modelcontextprotocol/client';
import {getDefaultEnvironment} from '@modelcontextprotocol/client/stdio';
import {spawnOwned} from './process-lifecycle';
import type {ServerConfig} from './connections';
import {assertDepth,fault} from './driver-io';

// Keep SDK framing/validation and its safe inherited environment, but own the
// process session: SDK stdio only disposes its immediate child.
class OwnedStdioTransport implements Transport {
 onclose?:()=>void;
 onerror?:(error:Error)=>void;
 onmessage?:(message:JSONRPCMessage)=>void;
 private owned?:ReturnType<typeof spawnOwned>;
 private closing?:Promise<void>;
 private started=false;
 private ended=false;
 private buffer=new ReadBuffer({maxBufferSize:1024*1024});
 constructor(private config:ServerConfig){}
 async start():Promise<void>{
  if(this.started||this.closing)throw fault('unavailable');this.started=true;
  const owned=this.owned=spawnOwned(this.config.command!,this.config.args??[],{env:{...getDefaultEnvironment(),...this.config.env},cwd:this.config.cwd,stdio:['pipe','pipe','pipe']});
  const child=owned.child;let stderr=0;
  child.on('error',()=>{this.onerror?.(fault('unavailable'));void this.close();});
  child.stdin?.on('error',()=>{this.onerror?.(fault('unavailable'));void this.close();});
  child.stdout?.on('error',()=>{this.onerror?.(fault('unavailable'));void this.close();});
  child.stderr?.on('error',()=>{void this.close();});
  child.stderr?.on('data',(chunk:Buffer)=>{stderr+=chunk.length;if(stderr>65536)void this.close();});
  child.stdout?.on('data',(chunk:Buffer)=>{
   if(this.closing)return;
   try{this.buffer.append(chunk);while(!this.closing){const message=this.buffer.readMessage();if(message===null)break;this.onmessage?.(message);}}
   catch{this.onerror?.(fault('unsupported','Remote output exceeds the limit or is invalid.'));void this.close();}
  });
  // A wrapper may exit while descendants retain its pipes: exit, not close.
  child.once('exit',()=>{void this.close();});
  await new Promise<void>((resolve,reject)=>{
   const spawned=()=>{child.removeListener('error',failed);resolve();};
   const failed=()=>{child.removeListener('spawn',spawned);reject(fault('unavailable'));};
   child.once('spawn',spawned);child.once('error',failed);
  });
 }
 async send(message:JSONRPCMessage):Promise<void>{
  const stdin=this.owned?.child.stdin;if(this.closing||!stdin||stdin.destroyed)throw fault('unavailable');
  await new Promise<void>((resolve,reject)=>stdin.write(serializeMessage(message),error=>error?reject(fault('unavailable')):resolve()));
 }
 close():Promise<void>{return this.closing??=(async()=>{
  await this.owned?.close();this.buffer.clear();if(!this.ended){this.ended=true;this.onclose?.();}
 })();}
}
export interface Session {client:Client;tools:Tool[];close():Promise<void>}
export function guardedFetch(endpoint:URL,signal:AbortSignal,check:()=>void,extraOrigins:Set<string>=new Set(),network:typeof fetch=fetch,allowAuthStatus=false):typeof fetch {
 return async(input,init)=>{
 check();const url=new URL(input instanceof Request?input.url:String(input));
 if((url.origin!==endpoint.origin&&!extraOrigins.has(url.origin))||url.username||url.password||url.hash||url.protocol!=='https:')throw fault('unsupported','Cross-origin network access is not approved.');
 const combined=AbortSignal.any([signal,...(init?.signal?[init.signal]:[]),AbortSignal.timeout(60000)]);
 const response=await network(input,{...init,redirect:'manual',signal:combined});check();
 if(response.status>=300&&response.status<400){await response.body?.cancel();throw fault('unsupported','Remote redirects are not permitted.');}
 if(!allowAuthStatus&&(response.status===401||response.status===403)){await response.body?.cancel();throw fault('auth-required');}
 if(!response.body)return response;
 let bytes=0;const reader=response.body.getReader();
 const stream=new ReadableStream<Uint8Array>({async pull(controller){try{check();const {done,value}=await reader.read();check();if(done){controller.close();return;}bytes+=value.byteLength;if(bytes>1024*1024)throw fault('unsupported','Remote output exceeds the limit.');controller.enqueue(value);}catch(e){await reader.cancel().catch(()=>{});controller.error(e);}},async cancel(){await reader.cancel();}});
 return new Response(stream,{status:response.status,statusText:response.statusText,headers:response.headers});
 };
}
export async function openSession(config:ServerConfig,signal:AbortSignal,check:()=>void,auth?:OAuthClientProvider,network:typeof fetch=fetch):Promise<Session>{
 check();const client=new Client({name:'RiftCode-Context',version:'1'},{capabilities:{},inputRequired:{autoFulfill:false},listMaxPages:8});
 let transport:Transport;let cleaning=false;
 if(config.kind==='stdio'){
 transport=new OwnedStdioTransport(config);
 }else transport=new StreamableHTTPClientTransport(new URL(config.endpoint!),{requestInit:{headers:config.headers,redirect:'manual'},fetch:((input,init)=>guardedFetch(new URL(config.endpoint!),cleaning?AbortSignal.timeout(2000):signal,cleaning?()=>{}:check,new Set(),network)(input,init)),onInsufficientScope:'throw',authProvider:auth,reconnectionOptions:{maxRetries:0,maxReconnectionDelay:1000,initialReconnectionDelay:1000,reconnectionDelayGrowFactor:1}});
 let closing:Promise<void>|undefined;const close=()=>closing??=(async()=>{cleaning=true;if(transport instanceof StreamableHTTPClientTransport)await transport.terminateSession().catch(()=>{});await client.close().catch(()=>{});await transport.close().catch(()=>{});})();
 const onAbort=()=>{void close();};signal.addEventListener('abort',onAbort,{once:true});
 // Bounds the total messages, not only single-message bytes. No client-side capabilities/handlers.
 const originalStart=transport.start.bind(transport);let messages=0,bytes=0;
 transport.start=async()=>{const receive=transport.onmessage;transport.onmessage=(m,...args)=>{bytes+=Buffer.byteLength(JSON.stringify(m));if(++messages>256||bytes>2*1024*1024){void close();return;}try{assertDepth(m);check();}catch{void close();return;}receive?.(m,...args);};await originalStart();};
 try{
 await client.connect(transport,{signal,timeout:15000});check();
 const tools:Tool[]=[];let cursor:string|undefined;const seen=new Set<string>();
 for(let i=0;i<8;i++){
 const page=await client.listTools({cursor},{signal,timeout:15000});check();tools.push(...page.tools);if(tools.length>100)throw fault('unsupported','Server has more than 100 tools.');
 cursor=page.nextCursor;if(!cursor)break;if(seen.has(cursor)||i===7)throw fault('unsupported','Tool pagination exceeds the limit.');seen.add(cursor);
 }
 return {client,tools,close:async()=>{signal.removeEventListener('abort',onAbort);await close();}};
 }catch(e){signal.removeEventListener('abort',onAbort);await close();throw e;}
}
