import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile,chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {EventEmitter} from 'node:events';
import vm from 'node:vm';
import ts from 'typescript';
import {openSession} from '../src/main/remote-context/transport';
import {azureToken} from '../src/main/remote-context/azure-cli';
const wrapper=fileURLToPath(new URL('./fixtures/processfix-wrapper.cjs',import.meta.url));
const wait=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
async function running(pid:number){
 try{process.kill(pid,0);if(process.platform==='linux'){const stat=await readFile(`/proc/${pid}/stat`,'utf8');if(stat.slice(stat.lastIndexOf(')')+2).startsWith('Z '))return false;}return true;}catch{return false;}
}
async function pids(log:string){try{return (await readFile(log,'utf8')).trim().split('\n').map(line=>JSON.parse(line).pid as number);}catch{return [];}}
async function until(check:()=>Promise<boolean>,ms=2000){const start=Date.now();while(Date.now()-start<ms){if(await check())return true;await wait(20);}return check();}
async function fixture(run:(log:string)=>Promise<void>){const dir=await mkdtemp(path.join(tmpdir(),'processfix-'));const log=path.join(dir,'pids');try{await run(log);}finally{for(const pid of await pids(log))if(await running(pid))try{process.kill(pid,'SIGKILL');}catch{}await rm(dir,{recursive:true,force:true});}}
test('owned MCP wrapper tree exits on session disposal', {skip:process.platform==='win32'}, async()=>fixture(async log=>{
 const controller=new AbortController();
 const session=await openSession({kind:'stdio',command:process.execPath,args:[wrapper,'mcp',log]} as any,controller.signal,()=>{});
 assert.equal((await pids(log)).length,2);
 await session.close();
 assert.equal(await until(async()=>!(await Promise.all((await pids(log)).map(running))).some(Boolean)),true,'owned wrapper descendant survived session.close');
 assert.equal(await until(async()=>{for(const pid of await pids(log))try{process.kill(pid,0);return false;}catch{}return true;}),true,'wrapper must reap its worker before wrapper termination');
}));
for(const mode of ['cancel','timeout'] as const){
 test(`MCP ${mode} settles and kills an inherited-pipe wrapper tree`,{skip:process.platform==='win32'},async()=>fixture(async log=>{
  const controller=new AbortController();
  const pending=openSession({kind:'stdio',command:process.execPath,args:[wrapper,'silent',log]} as any,controller.signal,()=>{}).then(()=> 'success',()=> 'rejected');
  assert.equal(await until(async()=>(await pids(log)).length===2),true);
  if(mode==='cancel')controller.abort();
  assert.equal(await Promise.race([pending,wait(mode==='timeout'?17000:1000).then(()=>'blocked')]),'rejected');
  assert.equal(await until(async()=>!(await Promise.all((await pids(log)).map(running))).some(Boolean)),true);
 }));
}
test('Azure timeout settles with inherited pipes and kills its tree',{skip:process.platform==='win32'},async()=>fixture(async log=>{
 const executable=await azFixture(log);const start=performance.now();
 const pending=azureToken(new AbortController().signal,()=>{},executable).then(()=> 'success',()=> 'rejected');
 assert.equal(await until(async()=>(await pids(log)).length===2),true);
 assert.equal(await Promise.race([pending,wait(17000).then(()=>'blocked')]),'rejected');
 assert.ok(performance.now()-start>=14500,'real configured 15-second deadline was exercised');
 assert.equal(await until(async()=>!(await Promise.all((await pids(log)).map(running))).some(Boolean)),true);
}));
test('Azure stderr overflow rejects promptly and kills the tree',{skip:process.platform==='win32'},async()=>fixture(async log=>{
 const executable=await azFixture(log,'overflow');
 assert.equal(await Promise.race([azureToken(new AbortController().signal,()=>{},executable).then(()=> 'success',()=> 'rejected'),wait(2000).then(()=>'blocked')]),'rejected');
 assert.equal((await pids(log)).length,2);
 assert.equal(await until(async()=>!(await Promise.all((await pids(log)).map(running))).some(Boolean)),true);
}));
for(const scenario of ['live','exited','unc-root'] as const){
 test(`Windows lifecycle pure fixture (not native acceptance): ${scenario}`,async()=>{
  const source=await readFile(new URL('../src/main/remote-context/process-lifecycle.ts',import.meta.url),'utf8');
  const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
  const calls:any[]=[];
  const child=Object.assign(new EventEmitter(),{pid:12345,exitCode:scenario==='exited'?0:null,signalCode:null,stdin:{destroy(){}},stdout:{destroy(){}},stderr:{destroy(){}}});
  const spawn=(command:string,args:string[],options:any)=>{calls.push({command,args,options});if(calls.length===1)return child;const killer=Object.assign(new EventEmitter(),{kill(){}});queueMicrotask(()=>killer.emit('exit',0));return killer;};
  const exports:any={};
  vm.runInNewContext(compiled,{exports,require:(name:string)=>name==='node:child_process'?{spawn}:name==='node:path'?path:{},process:{platform:'win32',env:{SystemRoot:scenario==='unc-root'?'\\\\untrusted\\share':'C:\\Windows'}},setTimeout,clearTimeout});
  const owned=exports.spawnOwned('fixture.exe',[],{shell:true,detached:true});
  assert.equal(calls[0].options.shell,false);assert.equal(calls[0].options.detached,false);
  await owned.close();
  if(scenario==='live'){
   assert.equal(calls.length,2);assert.equal(calls[1].command,'C:\\Windows\\System32\\taskkill.exe');
   assert.equal(JSON.stringify(calls[1].args),JSON.stringify(['/PID','12345','/T','/F']));
   assert.equal(calls[1].options.shell,false);
  }else assert.equal(calls.length,1,'exited/reused PID or network executable path must not authorize taskkill');
 });
}

test('POSIX escalation never adopts a reused group identity after TERM',async()=>{
 const source=await readFile(new URL('../src/main/remote-context/process-lifecycle.ts',import.meta.url),'utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 const child=Object.assign(new EventEmitter(),{pid:12345,exitCode:null as number|null,signalCode:null,stdin:{destroy(){}},stdout:{destroy(){}},stderr:{destroy(){}}});
 let birth='original';const signals:string[]=[];
 const stat=()=>{const fields=Array(20).fill('0');fields[0]='S';fields[2]='12345';fields[19]=birth;return '12345 (owned fixture) '+fields.join(' ');};
 const exports:any={};
 vm.runInNewContext(compiled,{exports,require:(name:string)=>name==='node:child_process'?{spawn:()=>child}:name==='node:fs'?{readdirSync:()=>['12345'],readFileSync:stat}:path,
  process:{platform:'linux',kill:(_pid:number,signal:string)=>{signals.push(signal);if(signal==='SIGTERM')setTimeout(()=>{birth='reused';child.exitCode=0;child.emit('exit',0);},0);}},setTimeout,clearTimeout});
 const owned=exports.spawnOwned('fixture',[]);child.emit('spawn');await owned.close();
 assert.deepEqual(signals,['SIGTERM'],'exit must not replace the pre-TERM generation fence with a new process group');
});
async function azFixture(log:string,mode='azure'){
 const executable=path.join(path.dirname(log),'processfix-az');
 await writeFile(executable,`#!${process.execPath}\nprocess.argv=[process.execPath,${JSON.stringify(wrapper)},${JSON.stringify(mode)},${JSON.stringify(log)}];require(${JSON.stringify(wrapper)});\n`);
 await chmod(executable,0o700);return executable;
}
test('Azure cancellation settles before inherited pipes close and reaps its tree', {skip:process.platform==='win32'}, async()=>fixture(async log=>{
 const executable=await azFixture(log),controller=new AbortController();
 const result=azureToken(controller.signal,()=>{},executable).then(()=> 'success',()=> 'rejected');
 assert.equal(await until(async()=>(await pids(log)).length===2),true);
 controller.abort();
 assert.equal(await Promise.race([result,wait(100).then(()=>'blocked')]),'rejected','cancellation waited for inherited pipe close');
 assert.equal(await running((await pids(log))[1]),true,'rejection must precede the TERM-resistant pipe holder exit');
 assert.equal(await until(async()=>!(await Promise.all((await pids(log)).map(running))).some(Boolean)),true,'Azure descendant survived cancellation');
}));
