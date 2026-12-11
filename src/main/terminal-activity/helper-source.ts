/** Shipped code, materialized privately by main; no dependency on checkout/PATH/modules. */
export const helperSource = String.raw`'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const C=fs.constants,MAX=65536,MAX_MAIL=4096,MAX_PENDING=64;
let binding,dir,locked=false;
function read(file,max){const fd=fs.openSync(file,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);try{const st=fs.fstatSync(fd);if(!st.isFile()||st.nlink!==1||st.size>max)throw Error();const b=Buffer.alloc(max+1);const n=fs.readSync(fd,b,0,b.length,0);if(n>max)throw Error();return b.subarray(0,n).toString('utf8');}finally{fs.closeSync(fd);}}
function loss(){try{if(dir)fs.writeFileSync(path.join(dir,'lost'),'1',{flag:'wx',mode:0o600});}catch{}}
function atomic(name,text){const temp=path.join(dir,'.tmp-'+crypto.randomBytes(12).toString('hex'));try{fs.writeFileSync(temp,text,{flag:'wx',mode:0o600});fs.renameSync(temp,path.join(dir,name));}finally{try{fs.unlinkSync(temp);}catch{}}}
function emit(raw){
 try{
  if(!raw||typeof raw!=='object'||raw.cwd!==binding.root||raw.agent_id||raw.agent_type)return;
  const sid=raw.session_id,event=raw.hook_event_name;
  if(typeof sid!=='string'||!/^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$/.test(sid)||!binding.events.includes(event))return;
  const entry={event,session:sid};
  if(event==='MessageDisplay'){
   if(typeof raw.turn_id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(raw.turn_id)||typeof raw.message_id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(raw.message_id)||!Number.isSafeInteger(raw.index)||raw.index<0||raw.index>1000000||typeof raw.final!=='boolean')return;
   entry.displayTurn=raw.turn_id;entry.displayId=raw.message_id;entry.displayIndex=raw.index;entry.displayFinal=raw.final;
  }
  if(binding.provider==='codex'&&event!=='SessionStart'){
   if(typeof raw.turn_id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(raw.turn_id))return;
   entry.turn=raw.turn_id;
  }
  if(event==='SessionStart'){
   if(!['startup','resume','clear','compact','fork'].includes(raw.source))return;
   entry.source=raw.source;
  }
  if(event==='Notification'){
   if(!['permission_prompt','idle_prompt'].includes(raw.notification_type))return;
   entry.notification=raw.notification_type;
  }
  // One allocator under an exclusive lock: no independent helpers race sequence increments.
  const lock=path.join(dir,'lock'),deadline=Date.now()+100;
  for(;;){try{fs.mkdirSync(lock,{mode:0o700});locked=true;break;}catch{if(Date.now()>=deadline){loss();return;}Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,5);}}
  if(fs.readdirSync(dir).filter(n=>/^e-\d+\.json$/.test(n)).length>=MAX_PENDING){loss();return;}
  let sequence=0;try{sequence=Number(read(path.join(dir,'sequence'),32));}catch{}
  if(!Number.isSafeInteger(sequence)||sequence<0||sequence>=Number.MAX_SAFE_INTEGER-1){loss();return;}
  sequence++;
  const body=JSON.stringify({binding:binding.id,generation:binding.generation,root:binding.root,sequence,...entry});
  const mac=crypto.createHmac('sha256',binding.secret).update(body).digest('hex');
  const text=JSON.stringify({body,mac});if(Buffer.byteLength(text)>MAX_MAIL){loss();return;}
  // Publish the sequence first: a lost callback becomes an observed gap, never success.
  atomic('sequence',String(sequence));atomic('e-'+sequence+'.json',text);
 }catch{loss();}finally{if(locked){try{fs.rmdirSync(path.join(dir,'lock'));}catch{}}}
}
try{
 const file=process.argv[2];if(!path.isAbsolute(file))process.exit(0);
 dir=path.dirname(file);const st=fs.lstatSync(dir);
 if(!st.isDirectory()||st.isSymbolicLink()||(st.mode&0o077))process.exit(0);
 binding=JSON.parse(read(file,8192));
 if(typeof binding.secret!=='string'||!/^[a-f0-9]{64}$/.test(binding.secret)||!Array.isArray(binding.events))process.exit(0);
 let chunks=[],size=0;
 const timer=setTimeout(()=>{loss();process.exit(0);},500);
 process.stdin.on('error',()=>process.exit(0));
 process.stdin.on('data',chunk=>{size+=chunk.length;if(size>MAX){loss();process.exit(0);}chunks.push(chunk);});
 process.stdin.on('end',()=>{clearTimeout(timer);try{emit(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch{loss();}process.exit(0);});
}catch{process.exit(0);}
`;
