import {test} from 'node:test';import assert from 'node:assert/strict';
import {GenerationManager} from '../src/main/context-generation/manager';
test('manager retires every native epoch, failed cleanup is retryable and acquisition cannot rebase',async()=>{
 let epoch='one',fail=true,disposals=0,creates=0;const binding=()=>({key:'same-root',epoch,snapshot:{} as any});
 const manager=new GenerationManager({getBinding:binding,create:async()=>{creates++;return {dispose:async()=>{disposals++;if(fail)throw Error('retry')}} as any}});
 await manager.current();epoch='two';await assert.rejects(manager.current(),/retry/);assert.equal(creates,1);fail=false;await manager.current();assert.equal(creates,2);assert.equal(disposals,2);await manager.invalidate();assert.equal(disposals,3);
});
