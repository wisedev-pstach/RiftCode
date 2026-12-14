import {test} from 'node:test';import assert from 'node:assert/strict';
import {RemoteContextManager} from '../src/main/remote-context/manager';
const deferred=()=>{let resolve!:(v?:any)=>void;const promise=new Promise<any>(r=>resolve=r);return {resolve,promise}};
test('manager retires late-created service and awaits cleanup before replacement',async()=>{
 let binding:any={key:'a',epoch:'a1',snapshot:{root:'/a'}};const creation=deferred(),cleanup=deferred(),began=deferred();const events:string[]=[];let first=true;
 const manager=new RemoteContextManager({userData:'/data',getBinding:()=>binding,create:async()=>{if(first){first=false;began.resolve();await creation.promise;return {dispose:async()=>{events.push('dispose');await cleanup.promise}} as any}events.push('new');return {dispose:async()=>{}} as any}});
 const old=manager.current();await began.promise;binding={...binding,key:'b',epoch:'b1'};const invalid=manager.invalidate();const next=manager.current();creation.resolve();await new Promise(r=>setImmediate(r));assert.deepEqual(events,['dispose']);cleanup.resolve();await assert.rejects(old);await invalid;await next;assert.deepEqual(events,['dispose','new']);await manager.invalidate();
});
test('factory-owned driver remains retryable when service initialization and disposal fail',async()=>{let attempts=0,creations=0;const manager=new RemoteContextManager({userData:'/data',getBinding:()=>({key:'a',epoch:'a',snapshot:{} as any}),create:async(options)=>{creations++;(options as any).ownCleanup(async()=>{if(++attempts<3)throw Error('driver cleanup failed')});throw Error('initialization failed')}});
 await assert.rejects(manager.current(),/cleanup failed/);assert.equal(attempts,1);await assert.rejects(manager.invalidate(),/cleanup failed/);assert.equal(attempts,2);await manager.invalidate();assert.equal(attempts,3);assert.equal(creations,1);
});
test('failed remote shutdown stays owned for retry',async()=>{let tries=0;const manager=new RemoteContextManager({userData:'/data',getBinding:()=>({key:'a',epoch:'a',snapshot:{} as any}),create:async()=>({dispose:async()=>{if(++tries===1)throw Error('retry')}} as any)});await manager.current();await assert.rejects(manager.invalidate());await manager.invalidate();assert.equal(tries,2)});
