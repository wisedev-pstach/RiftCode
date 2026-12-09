import {spawn,spawnSync,type ChildProcess,type SpawnOptions} from 'node:child_process';
import {readFileSync,readdirSync} from 'node:fs';
import path from 'node:path';

// Only children created here are eligible. No provider PTY / global process discovery.
// A fresh POSIX session isolates the complete ordinary wrapper tree from Rift.
export function spawnOwned(command:string,args:string[],options:SpawnOptions={}) {
 const child=spawn(command,args,{...options,shell:false,detached:process.platform!=='win32',windowsHide:true});
 let closing:Promise<void>|undefined;
 let members=new Map<number,string>();
 const snapshot=()=>{
  const found=new Map<number,string>();if(!child.pid)return found;
  if(process.platform==='linux'){
   try{for(const name of readdirSync('/proc')){if(!/^\d+$/.test(name))continue;try{
    const stat=readFileSync(`/proc/${name}/stat`,'utf8');const fields=stat.slice(stat.lastIndexOf(')')+2).split(' ');
    if(Number(fields[2])===child.pid)found.set(Number(name),fields[19]);
   }catch{}}}catch{}
  }else if(process.platform!=='win32'){
   // Fixed executable/arguments; lstart pins the generation, never a caller command.
   const ps=spawnSync('/bin/ps',['-axo','pid=,pgid=,lstart='],{encoding:'utf8',timeout:500,maxBuffer:2*1024*1024,shell:false});
   if(ps.status===0)for(const line of ps.stdout.split('\n')){const match=line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/);if(match&&Number(match[2])===child.pid)found.set(Number(match[1]),match[3]);}
  }
  return found;
 };
 const remember=()=>{members=snapshot();};
 child.once('spawn',remember);
 // Before teardown, exit is independent of inherited pipe holders: capture
 // survivors. Once TERM starts, freeze the fence; an exit notification must
 // never adopt replacement identities and authorize a later KILL against them.
 const onExit=()=>{if(!closing)remember()};
 child.once('exit',onExit);
 const signalGroup=(signal:NodeJS.Signals)=>{
  if(!child.pid)return;
  const current=snapshot();
  if(![...members].some(([pid,birth])=>current.get(pid)===birth))return;
  try{process.kill(-child.pid,signal);}catch{}
 };
 const close=()=>closing??=(async()=>{
  if(process.platform==='win32'){
   // taskkill must be launched while our ChildProcess is still live. Never retry a
   // stored PID after exit (it could name an unrelated, reused process).
   if(child.pid&&child.exitCode===null&&child.signalCode===null){
    const root=process.env.SystemRoot;
    if(root&&/^[A-Za-z]:\\/.test(root)&&path.win32.isAbsolute(root))await new Promise<void>(resolve=>{
     const killer=spawn(path.win32.join(root,'System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{shell:false,windowsHide:true,stdio:'ignore'});
     const done=()=>{clearTimeout(timer);killer.removeListener('error',done);killer.removeListener('exit',done);resolve();};
     const timer=setTimeout(()=>{killer.kill();done();},500);
     killer.once('error',done);killer.once('exit',done);
    });
   }
  }else{
   // Capture before TERM, then require a surviving original group member before
   // escalation. An emptied/reused numeric group is not authority to signal it.
   if(child.exitCode===null&&child.signalCode===null)remember();
   signalGroup('SIGTERM');
   await new Promise<void>(resolve=>setTimeout(resolve,150));
   signalGroup('SIGKILL');
  }
  // Never await `close`: unrelated pipe holders can prevent it indefinitely.
  await boundedExit(child,150);
  child.stdin?.destroy();child.stdout?.destroy();child.stderr?.destroy();
  child.removeListener('spawn',remember);child.removeListener('exit',onExit);
 })();
 return {child,close};
}
function boundedExit(child:ChildProcess,ms:number):Promise<void>{
 if(child.exitCode!==null||child.signalCode!==null||!child.pid)return Promise.resolve();
 return new Promise(resolve=>{
  const done=()=>{clearTimeout(timer);child.removeListener('exit',done);child.removeListener('error',done);resolve();};
  const timer=setTimeout(done,ms);child.once('exit',done);child.once('error',done);
 });
}
