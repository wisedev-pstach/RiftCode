import {scratch} from './scratch';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {join} from 'node:path';
import {createRemoteContextService} from '../src/main/remote-context/service';
import type {RemoteDriver} from '../src/main/remote-context/driver-api';
import {RemoteStore} from '../src/main/remote-context/store';
import {createRemoteDriver} from '../src/main/remote-context/driver';

async function fixture(){
 const dir=await fs.mkdtemp(scratch('remote-revocation-'));const root=join(dir,'repo');await fs.mkdir(root);await fs.mkdir(join(dir,'other'));await fs.mkdir(join(dir,'data'));
 let epoch=0;const snapshot:any={root,comparisonId:'A',targetBranch:null,startRevision:'a',endRevision:null,includeUntracked:true,updatedAt:1};
 const connection=(id:string)=>({id,label:id,originProvider:null,transport:'https',status:'connected',endpointOrigin:'https://fixture.test',detail:''} as const);
 let registry=[connection('old'),connection('unrelated')];
 const doc={family:'confluence',url:'https://fixture.test/wiki/pages/1',title:'Private fixture',body:'Distinct private last-good body',version:'1',partial:false} as const;
 const driver:RemoteDriver={describe:async()=>registry,importConnections:async()=>{registry=[connection('new'),connection('unrelated')];return [connection('new')]},forget:async id=>{registry=registry.filter(c=>c.id!==id)},fetch:async()=>doc,dispose:async()=>{},connect:async id=>connection(id),authorize:async id=>connection(id),addHttpConnection:async()=>connection('new'),addAzureCliConnection:async()=>connection('new')};
 const options={userData:join(dir,'data'),getRepository:()=>({snapshot,epoch:String(epoch)}),driver};
 const service=await createRemoteContextService(options);
 const load=async(s=service)=>{const r=await s.load({requestId:'load'+(++epoch)});assert.ok(r.ok);if(!r.ok)throw Error();return r};
 const seed=async(id:string)=>{const l=await load();const r=await service.fetch({scope:l.scope,requestId:'fetch'+id,connectionId:id,url:doc.url,sourceId:null});assert.ok(r.ok);if(!r.ok)throw Error();assert.ok((await service.setIncluded({scope:l.scope,requestId:'include'+id,sourceId:r.value.id,included:true})).ok);return r.value};
 return {dir,snapshot,driver,options,service,load,seed,doc,cleanup:async()=>{await service.dispose();await fs.rm(dir,{recursive:true,force:true})}};
}
test('actual selected-config MCP generation replacement and forget stay revoked after driver/service restart',async()=>{const f=await fixture();let service:any;try{
 const config=join(f.dir,'owned-config.json');const writeConfig=(account:string)=>fs.writeFile(config,JSON.stringify({mcpServers:{fixture:{command:process.execPath,args:[new URL('./fixtures/remote-mcp-stdio.cjs',import.meta.url).pathname],env:{FIXTURE_ACCOUNT:account}}}}));
 const makeDriver=()=>createRemoteDriver({userData:f.options.userData,isCurrent:()=>true,chooseConfigFile:async()=>config,confirmStart:async()=>true,openAuthorization:async()=>{throw Error('No browser permitted')},secretBox:{available:()=>false,encrypt:()=>{throw Error()},decrypt:()=>{throw Error()}}});
 const value=<T>(r:any):T=>{assert.ok(r.ok,JSON.stringify(r));return r.value};
 await writeConfig('A');service=await createRemoteContextService({...f.options,driver:await makeDriver()});let loaded=await service.load({requestId:'actual-load'});assert.ok(loaded.ok);let scope=loaded.scope;
 const imported=value<any[]>(await service.importConnections({scope,requestId:'actual-import',provider:'claude'}));const old=imported[0].id;
 value(await service.connect({scope,requestId:'actual-connect',connectionId:old}));const fetched=value<any>(await service.fetch({scope,requestId:'actual-fetch',connectionId:old,url:'https://example.atlassian.net/wiki/pages/123',sourceId:null}));value(await service.setIncluded({scope,requestId:'actual-include',sourceId:fetched.id,included:true}));
 const unchanged=value<any[]>(await service.importConnections({scope,requestId:'actual-unchanged',provider:'claude'}));assert.equal(unchanged[0].id,old);
 f.snapshot.comparisonId='B';loaded=await service.load({requestId:'actual-B'});scope=loaded.scope;await writeConfig('B');const replaced=value<any[]>(await service.importConnections({scope,requestId:'actual-reimport',provider:'claude'}));assert.notEqual(replaced[0].id,old);
 f.snapshot.comparisonId='A';loaded=await service.load({requestId:'actual-return-A'});assert.deepEqual(value<any>(loaded).sources,[]);scope=loaded.scope;
 value(await service.connect({scope,requestId:'actual-new-connect',connectionId:replaced[0].id}));const fresh=value<any>(await service.fetch({scope,requestId:'actual-new-fetch',connectionId:replaced[0].id,url:fetched.url,sourceId:null}));assert.equal(fresh.included,false);value(await service.setIncluded({scope,requestId:'actual-new-include',sourceId:fresh.id,included:true}));
 f.snapshot.comparisonId='B';loaded=await service.load({requestId:'actual-B-forget'});value(await service.forgetConnection({scope:loaded.scope,requestId:'actual-forget',connectionId:replaced[0].id}));const again=value<any[]>(await service.importConnections({scope:loaded.scope,requestId:'actual-reimport-forgotten',provider:'claude'}));assert.ok(![old,replaced[0].id].includes(again[0].id));
 await service.dispose();f.snapshot.comparisonId='A';service=await createRemoteContextService({...f.options,driver:await makeDriver()});loaded=await service.load({requestId:'actual-restarted'});assert.deepEqual(value<any>(loaded).sources,[]);
 }finally{await service?.dispose();await f.cleanup()}});
test('inclusion publication and replacement serialize without resurrecting the replaced source',async()=>{const f=await fixture();const write=RemoteStore.prototype.write;let release!:()=>void;let pending:Promise<any>|undefined;try{
 const old=await f.seed('old');const l=await f.load();let entered!:()=>void;const started=new Promise<void>(r=>entered=r);const gate=new Promise<void>(r=>release=r);
 RemoteStore.prototype.write=async function(key,sources,guard){entered();await gate;return write.call(this,key,sources,guard)};
 pending=f.service.setIncluded({scope:l.scope,requestId:'pending-include',sourceId:old.id,included:false});await started;
 let replaced=false;const importing=f.service.importConnections({scope:l.scope,requestId:'replace-mid-write',provider:'claude'}).then(r=>{replaced=true;return r});await new Promise(r=>setImmediate(r));assert.equal(replaced,false);release();assert.equal((await pending).ok,true);assert.ok((await importing).ok);
 assert.deepEqual((await f.load()).value.sources,[]);
 }finally{release?.();await pending;RemoteStore.prototype.write=write;await f.cleanup()}});
test('every inclusion publication checks the driver registry without relying on a preceding load',async()=>{const f=await fixture();try{
 const old=await f.seed('old');const l=await f.load();await f.driver.forget('old',new AbortController().signal);
 const included=await f.service.setIncluded({scope:l.scope,requestId:'include-revoked',sourceId:old.id,included:true});assert.equal(included.ok,false);assert.deepEqual((await f.load()).value.sources,[]);
 }finally{await f.cleanup()}});
test('failed cache cleanup cannot revive revoked sources or discard unrelated last-good',async()=>{const f=await fixture();const write=RemoteStore.prototype.write;try{
 await f.seed('old');const kept=await f.seed('unrelated');const l=await f.load();const directory=join(f.options.userData,'remote-context-snapshots');const files=await fs.readdir(directory);const before=await Promise.all(files.map(name=>fs.readFile(join(directory,name),'utf8')));
 RemoteStore.prototype.write=async()=>{throw Error('owned fixture write failure')};const forgotten=await f.service.forgetConnection({scope:l.scope,requestId:'forget-fails-cleanup',connectionId:'old'});assert.equal(forgotten.ok,false);RemoteStore.prototype.write=write;
 assert.deepEqual(await Promise.all(files.map(name=>fs.readFile(join(directory,name),'utf8'))),before);
 const reopened=await createRemoteContextService(f.options);try{const after=await f.load(reopened);assert.deepEqual(after.value.sources,[{...kept,included:true}])}finally{await reopened.dispose()}
 }finally{RemoteStore.prototype.write=write;await f.cleanup()}});
test('replacement immediately fences pending fetch and inclusion, retaining unrelated included last-good',async()=>{const f=await fixture();try{
 const old=await f.seed('old');const unrelated=await f.seed('unrelated');const l=await f.load();
 let release!:(v:any)=>void,started!:()=>void;const entered=new Promise<void>(r=>started=r);f.driver.fetch=async()=>{started();return new Promise(r=>release=r)};
 const pending=f.service.fetch({scope:l.scope,requestId:'pending',connectionId:'old',url:f.doc.url,sourceId:old.id});await entered;
 const imported=await f.service.importConnections({scope:l.scope,requestId:'import',provider:'claude'});assert.ok(imported.ok);
 const included=await f.service.setIncluded({scope:l.scope,requestId:'obsolete-include',sourceId:old.id,included:true});
 release(f.doc);const fetched=await pending;assert.equal(included.ok,false,'old inclusion must be rejected before a subsequent load');assert.equal(fetched.ok,false,'old in-flight body must not publish');
 const after=await f.load();assert.deepEqual(after.value.sources.map(s=>s.id),[unrelated.id]);assert.equal(after.value.sources[0].included,true);assert.equal(after.value.sources[0].body,unrelated.body);
 f.driver.fetch=async()=>f.doc;const fresh=await f.service.fetch({scope:after.scope,requestId:'fresh',connectionId:'new',url:f.doc.url,sourceId:null});assert.ok(fresh.ok);if(fresh.ok)assert.equal(fresh.value.included,false);
 }finally{await f.cleanup()}});
test('forgotten IDs remain quarantined across comparison/root A-B-A and restart',async()=>{const f=await fixture();try{
 await f.seed('old');f.snapshot.comparisonId='B';const l=await f.load();assert.ok((await f.service.forgetConnection({scope:l.scope,requestId:'forget',connectionId:'old'})).ok);
 f.snapshot.comparisonId='A';assert.deepEqual((await f.load()).value.sources,[]);
 await f.service.dispose();f.snapshot.root=join(f.dir,'other');const other=await createRemoteContextService(f.options);try{assert.deepEqual((await f.load(other)).value.sources,[])}finally{await other.dispose()}
 f.snapshot.root=join(f.dir,'repo');const reopened=await createRemoteContextService(f.options);try{assert.deepEqual((await f.load(reopened)).value.sources,[])}finally{await reopened.dispose()}
 }finally{await f.cleanup()}});
