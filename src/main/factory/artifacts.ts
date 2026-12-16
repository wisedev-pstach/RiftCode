import {join} from 'node:path';
import type {FactoryArtifact} from '../../shared/factory';
import {type FactoryStore,type PublishFactoryObject,newId,sha256,readRecord,safeRead,publishBytes,publishRecord,withStoreLock} from './store';
const extensions={markdown:'md',mermaid:'mmd',patch:'patch',source:'bin',receipt:'log'} as const;
/** Trusted native writers only. Receipts must be created by the verifier, never renderer/model prose. */
export async function writeArtifact(store:FactoryStore,input:{kind:FactoryArtifact['kind'];content:string|Buffer}):Promise<FactoryArtifact>{return withStoreLock(store,()=>writeArtifactUnlocked(store,input));}
/** Batch primitive: caller must hold withStoreLock. */
export async function writeArtifactUnlocked(store:FactoryStore,input:{kind:FactoryArtifact['kind'];content:string|Buffer},publish:PublishFactoryObject=(name,bytes)=>publishBytes(store,name,bytes)):Promise<FactoryArtifact>{
 if(!Object.hasOwn(extensions,input.kind))throw new Error('Invalid factory artifact kind.');
 const bytes=Buffer.isBuffer(input.content)?input.content:Buffer.from(input.content);
 const hash=sha256(bytes);
 const id=input.kind==='source'?`source-${hash.slice(0,8)}-${hash.slice(8,12)}-${hash.slice(12,16)}-${hash.slice(16,20)}-${hash.slice(20,32)}`:newId('artifact');
 const record:FactoryArtifact={version:1,id,scope:store.scope,kind:input.kind,fileName:`${id}.${extensions[input.kind]}`,sha256:hash,bytes:bytes.length,createdAt:new Date().toISOString()};
 if(input.kind==='source'){
  const prior=await readRecord<FactoryArtifact>(store,id).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
  if(prior){
   if(prior.kind!=='source'||prior.fileName!==record.fileName||prior.sha256!==hash||prior.bytes!==bytes.length)throw new Error('Factory snapshot source identity mismatch.');
   const saved=await safeRead(store,join(store.directory,prior.fileName),bytes.length);
   if(!saved.equals(bytes))throw new Error('Factory snapshot source integrity mismatch.');
   return prior;
  }
  // A store may contain the data from an interrupted publication. Reuse
  // only the byte-identical object before publishing its missing record.
  const interrupted=await safeRead(store,join(store.directory,record.fileName),bytes.length)
   .catch(error=>{if(error.code==='ENOENT')return null;throw error;});
  if(interrupted&&!interrupted.equals(bytes))throw new Error('Factory snapshot source integrity mismatch.');
  if(!interrupted)await publish(record.fileName,bytes);
 }else await publish(record.fileName,bytes);
 await publishRecord(store,record,publish);return record;
}
export async function readArtifact(store:FactoryStore,id:string,max?:number):Promise<{record:FactoryArtifact;content:Buffer}>{
 const record=await readRecord<FactoryArtifact>(store,id);
 if((!id.startsWith('artifact-')&&!(id.startsWith('source-')&&record.kind==='source'))||!Object.hasOwn(extensions,record.kind)||record.fileName!==`${id}.${extensions[record.kind]}`)throw new Error('Invalid factory artifact metadata.');
 const content=await safeRead(store,join(store.directory,record.fileName),max);if(content.length!==record.bytes||sha256(content)!==record.sha256)throw new Error('Factory artifact integrity mismatch; interrupted.');return {record,content};
}
