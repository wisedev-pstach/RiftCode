import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createContextGenerationBridge} from '../src/shared/context-generation';

test('new native namespace preserves exact arguments, rejects foreign senders and invalid payloads before service acquisition, and fences late replies',async()=>{
 const {registerGenerationHandlers}=await import('../src/main/context-generation/bridge');
 const handlers=new Map<string,Function>();let acquired=0,current=true;let release:(v:unknown)=>void=()=>{};
 registerGenerationHandlers({handle:(channel,handler)=>{handlers.set(channel,handler);},authorize:event=>{if(event!=='owned')throw Error('foreign sender');return ()=>{if(!current)throw Error('stale lifetime');};},service:async()=>{acquired++;return {load:async()=>new Promise(r=>{release=r;})} as any;}});
 assert.equal(handlers.size,7);
 const scope={repositoryToken:'r',comparisonToken:'c'};
 await assert.rejects(handlers.get('rift:context-generation:load')!('foreign',{scope}),/foreign/);assert.equal(acquired,0);
 await assert.rejects(handlers.get('rift:context-generation:load')!('owned',{scope,executable:'/arbitrary'}),/Invalid/);assert.equal(acquired,0);
 await assert.rejects(handlers.get('rift:context-generation:load')!('owned',{scope},'extra'),/argument/);assert.equal(acquired,0);
 const bridge=createContextGenerationBridge((channel,input)=>handlers.get(channel)!('owned',input));assert(Object.isFrozen(bridge));const loading=bridge.load({scope});await new Promise(r=>setTimeout(r,0));assert.equal(acquired,1);current=false;release({scope,accepted:null,outdated:false,providers:[]});await assert.rejects(loading,/stale/);
 const calls:any[]=[];const forwarded=createContextGenerationBridge(async(channel,input)=>{calls.push({channel,input});return null;});const inputs={load:{scope},prepare:{scope,provider:'claude' as const,sourceIds:['policy'],includeBackground:true},generate:{scope,planId:'plan',requestId:'generate-1',consent:true as const},accept:{scope,previewId:'preview'},setIncluded:{scope,included:true},cancel:{requestId:'cancel-1'}};for(const method of ['load','prepare','generate','accept','setIncluded','cancel'] as const)await (forwarded[method] as any)(inputs[method]);assert.deepEqual(calls,Object.entries(inputs).map(([method,input])=>({channel:'rift:context-generation:'+method,input})));
});
