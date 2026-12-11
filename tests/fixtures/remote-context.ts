import type {Page} from '@playwright/test';
import {contextFixture} from './context-workspace';
/** SYNTHETIC renderer DTO boundary. Not native transport or account authentication evidence. */
export async function remoteFixture(page:Page){
 await contextFixture(page);
 await page.addInitScript(()=>{
 const w=window as any;w.remoteCalls=[];w.remoteSources=[];w.providerRequests=[];
 const scope={repositoryToken:'remote-fixture',comparisonToken:'comparison-fixture'};
 const connection={id:'opaque-connection',label:'Synthetic account',originProvider:'claude',transport:'https',status:'connected',endpointOrigin:'https://fixture.atlassian.net',detail:'Synthetic boundary; not owner authenticated'};
 const ok=(i:any,value:any)=>({ok:true,requestId:i.requestId,scope,value});
 const record=(name:string,i:any)=>w.remoteCalls.push({name,input:i});
 w.rift.remoteContext={
 load:async(i:any)=>{record('load',i);if(w.delayRemoteLoad)await new Promise(r=>w.releaseRemoteLoad=r);if(w.failRemoteLoad)throw Error('Synthetic cache unavailable');return ok(i,{connections:[connection],sources:w.remoteSources});},
 importConnections:async(i:any)=>{record('importConnections',i);return ok(i,[{...connection,id:i.provider,label:'Imported '+i.provider,originProvider:i.provider,status:'disconnected'}]);},
 addHttpConnection:async(i:any)=>{record('addHttpConnection',i);return ok(i,connection);},addAzureCliConnection:async(i:any)=>{record('addAzureCliConnection',i);return ok(i,{...connection,id:'az',transport:'azure-cli',label:'Azure CLI',status:'disconnected',detail:'Run az login in your own terminal.'});},
 connect:async(i:any)=>{record('connect',i);return ok(i,{...connection,id:i.connectionId,status:'auth-required',detail:'Authorization required'});},
 authorize:async(i:any)=>{record('authorize',i);if(w.failAuthorize)return {ok:false,requestId:i.requestId,code:'unavailable',message:'Synthetic authorization failed. Check connection setup.'};return ok(i,{...connection,id:i.connectionId});},
 fetch:async(i:any)=>{record('fetch',i);if(w.delayRemoteFetch)await new Promise(r=>w.releaseRemoteFetch=r);if(w.rejectRemoteFetch)throw Error('OBSOLETE_FETCH_ERROR');if(w.failRefresh)return {ok:false,requestId:i.requestId,code:'timeout',message:'Synthetic refresh failed'};const s={id:i.sourceId??'snapshot-1',connectionId:i.connectionId,family:'confluence',url:i.url,title:'Synthetic retrieved page',body:'ACTUAL DTO SOURCE BODY\n<script>window.remoteInjected=true</script>\n![image](https://external.invalid/private.png)',version:'7',fetchedAt:1700000000000,lastAttemptAt:1700000000000,lastError:null,included:false,partial:false,contentHash:'synthetic-content-hash'};w.remoteSources=[s];return ok(i,s);},
 setIncluded:async(i:any)=>{record('setIncluded',i);if(w.delayRemoteInclude)await new Promise(r=>w.releaseRemoteInclude=r);if(w.failRemoteInclude)return {ok:false,requestId:i.requestId,code:'unavailable',message:'Synthetic inclusion failed'};w.remoteSources=w.remoteSources.map((s:any)=>s.id===i.sourceId?{...s,included:i.included}:s);return ok(i,w.remoteSources.find((s:any)=>s.id===i.sourceId));},
 removeSource:async(i:any)=>{record('removeSource',i);w.remoteSources=w.remoteSources.filter((s:any)=>s.id!==i.sourceId);return ok(i,null);},forgetConnection:async(i:any)=>ok(i,null),cancel:async(i:any)=>{record('cancel',i);}
 };
 w.rift.runAgent=async(...args:any[])=>{w.providerRequests.push(args);return {text:'Synthetic explicit run result',sessionId:null};};
 });await page.reload();
}
