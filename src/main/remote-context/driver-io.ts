import {constants} from 'node:fs';
import {open,lstat,mkdir,rename,unlink} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import type {RemoteErrorCode} from '../../shared/remote-context';
import type {RemoteFault} from './driver-api';
export function fault(code:RemoteErrorCode,message?:string):RemoteFault {
 return Object.assign(new Error(message??({invalid:'Invalid remote Context input.',stale:'Context scope changed.',cancelled:'Request cancelled.',timeout:'Remote request timed out.',unavailable:'Remote connection failed.',unsupported:'This server schema is not supported.', 'auth-required':'Authorization required.','configuration-changed':'Configuration changed; import and approve it again.'}[code])),{code});
}
export function fingerprint(s:string):string{return createHash('sha256').update(s).digest('hex');}
export async function boundedFile(file:string,max=1024*1024):Promise<string>{
 if(!path.isAbsolute(file))throw fault('invalid');
 for(let p=file;;p=path.dirname(p)){if((await lstat(p)).isSymbolicLink())throw fault('invalid');if(path.dirname(p)===p)break;}
 const before=await lstat(file);if(!before.isFile()||before.nlink!==1||before.size>max)throw fault('invalid');
 const fd=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{const a=await fd.stat();if(a.ino!==before.ino||a.dev!==before.dev)throw fault('invalid');
 const buffer=Buffer.alloc(max+1);let used=0;
 while(used<buffer.length){const r=await fd.read(buffer,used,buffer.length-used,null);if(!r.bytesRead)break;used+=r.bytesRead;}
 const b=await fd.stat(),named=await lstat(file);
 if(used>max||b.size!==a.size||b.mtimeMs!==a.mtimeMs||b.ino!==named.ino||b.dev!==named.dev||named.isSymbolicLink())throw fault('invalid');
 const text=buffer.subarray(0,used).toString('utf8');if(text.includes('\0'))throw fault('invalid');return text;
 }finally{await fd.close();}
}
export async function privateWrite(file:string,text:string):Promise<void>{
 await mkdir(path.dirname(file),{recursive:true,mode:0o700});const temp=file+'.'+randomUUID();
 try{await using fd=await open(temp,'wx',0o600);await fd.writeFile(text);await fd.sync();await rename(temp,file);}finally{await unlink(temp).catch(()=>{});}
}
export function assertDepth(value:unknown,max=24):void {
 const stack:[unknown,number][]=[[value,0]];let count=0;
 while(stack.length){const [v,d]=stack.pop()!;if(++count>20000||d>max)throw fault('unsupported');if(v&&typeof v==='object')for(const child of Object.values(v))stack.push([child,d+1]);}
}
