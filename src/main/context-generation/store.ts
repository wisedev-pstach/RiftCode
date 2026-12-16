import * as fs from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash,inside,noLinks,readText,relativePath,withFileLockRetry,syncDirectory} from '../context/io';
import {validGenerationModel,contextRoles,riskSeverities,type GeneratedContext} from '../../shared/context-generation';
import type {ContextScope} from '../../shared/context-workspace';
const MAX=8000000;
const exact=(v:any,keys:string[])=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&Object.keys(v).every(k=>keys.includes(k));
const text=(v:any,max=2400)=>typeof v==='string'&&!!v.trim()&&v.length<=max;
function validate(v:any):asserts v is GeneratedContext {
 const scope=(s:any)=>exact(s,['repositoryToken','comparisonToken'])&&text(s.repositoryToken,256)&&text(s.comparisonToken,256);
 if(!exact(v,['selection','id','scope','fingerprint','label','provider','createdAt','content','included',...(Object.hasOwn(v,'coverage')?['coverage']:[]),...(Object.hasOwn(v,'briefingStale')?['briefingStale']:[]),...(Object.hasOwn(v,'backgroundPaused')?['backgroundPaused']:[]),...(Object.hasOwn(v,'markdown')?['markdown']:[]),...(Object.hasOwn(v,'markdownLocation')?['markdownLocation']:[])])||!scope(v.scope)||!text(v.id,160)||!text(v.label,4096)||!['claude','codex','opencode'].includes(v.provider)||!/^[a-f0-9]{64}$/.test(v.fingerprint)||!Number.isSafeInteger(v.createdAt)||v.createdAt<=0||typeof v.included!=='boolean')throw Error('Invalid accepted context');
 if(v.backgroundPaused!==undefined&&(v.backgroundPaused!==true||v.provider!=='codex'||!v.markdown))throw Error('Invalid background pause state');
 if(v.markdown!==undefined&&(!text(v.markdown,120000)||Buffer.byteLength(v.markdown)>120000)||v.markdownLocation!==undefined&&!text(v.markdownLocation,4096))throw Error('Invalid saved Markdown');
 if(v.briefingStale!==undefined&&(v.briefingStale!==true||!v.markdown||v.included))throw Error('Invalid stale briefing state');
 const s=v.selection;if(!exact(s,['scope','provider','sourceIds','includeBackground',...(Object.hasOwn(s,'model')?['model']:[]),...(Object.hasOwn(s,'allSources')?['allSources']:[]),...(Object.hasOwn(s,'purpose')?['purpose']:[]),...(Object.hasOwn(s,'targetFile')?['targetFile']:[])])||s.model!==undefined&&!validGenerationModel(s.model)||s.allSources!==undefined&&s.allSources!==true||!scope(s.scope)||JSON.stringify(s.scope)!==JSON.stringify(v.scope)||s.provider!==v.provider||!Array.isArray(s.sourceIds)||s.sourceIds.length>24||new Set(s.sourceIds).size!==s.sourceIds.length||s.sourceIds.some((id:any)=>!text(id,256))||typeof s.includeBackground!=='boolean')throw Error('Invalid accepted selection');
 if(s.purpose!==undefined&&!['briefing','file'].includes(s.purpose)||s.purpose==='file'&&!relativePath(s.targetFile)||s.purpose!=='file'&&s.targetFile!==undefined)throw Error('Invalid saved analysis purpose');
 const c=v.content;if(!exact(c,['purpose','priorities','files'])||!Array.isArray(c.files)||c.files.length>1024||!Array.isArray(c.priorities)||c.priorities.length>12)throw Error('Invalid accepted content');
 const paths=new Set<string>();for(const f of c.files){if(!exact(f,['path','role','what','purpose','placement','watchFor',...(Object.hasOwn(f,'flows')?['flows']:[]),...(Object.hasOwn(f,'risks')?['risks']:[]),...(Object.hasOwn(f,'requirements')?['requirements']:[])])||!relativePath(f.path)||paths.has(f.path)||!contextRoles.includes(f.role))throw Error('Invalid accepted file');paths.add(f.path);}
 const claim=(c:any)=>{if(!exact(c,['text','evidence','uncertainty'])||!text(c.text)||!(c.uncertainty===null||text(c.uncertainty,1000))||!Array.isArray(c.evidence)||c.evidence.length>12||!c.evidence.length&&!c.uncertainty)throw Error('Invalid accepted claim');for(const e of c.evidence){if(exact(e,['sourceId'])&&(s.sourceIds.includes(e.sourceId)||e.sourceId==='manual-background'&&s.includeBackground))continue;if(exact(e,['path','line'])&&paths.has(e.path)&&Number.isSafeInteger(e.line)&&e.line>=1&&e.line<=32001)continue;throw Error('Invalid accepted citation');}};
 if(v.coverage!==undefined){const coverage=v.coverage;if(!exact(coverage,['files','sources','backgroundBytes','skippedFiles'])||!Array.isArray(coverage.files)||coverage.files.length>1024||!Array.isArray(coverage.sources)||coverage.sources.length!==s.sourceIds.length||!Array.isArray(coverage.skippedFiles)||coverage.skippedFiles.length>4096||!Number.isSafeInteger(coverage.backgroundBytes)||coverage.backgroundBytes<0||coverage.backgroundBytes>120000)throw Error('Invalid accepted coverage');
  const covered=new Set();for(const f of coverage.files){if(!exact(f,['path','bytes','lines',...(Object.hasOwn(f,'digest')?['digest']:[]),...(Object.hasOwn(f,'provenance')?['provenance']:[])])||!relativePath(f.path)||f.digest!==undefined&&(typeof f.digest!=='string'||!/^[a-f0-9]{64}$/.test(f.digest))||covered.has(f.path)||!Number.isSafeInteger(f.bytes)||f.bytes<0||f.bytes>32000||!Number.isSafeInteger(f.lines)||f.lines<1||f.lines>32001)throw Error('Invalid accepted code coverage');covered.add(f.path);if(f.provenance&&(!exact(f.provenance,['revision','side'])||!['end','preimage','working-tree'].includes(f.provenance.side)||!(f.provenance.revision===null||/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(f.provenance.revision))))throw Error('Invalid accepted revision coverage');}
  for(const f of coverage.skippedFiles)if(!exact(f,['path','reason'])||!text(f.path,4096)||!text(f.reason,4096))throw Error('Invalid accepted omissions');const sources=new Set();for(const source of coverage.sources){if(!exact(source,['id','label','bytes'])||!s.sourceIds.includes(source.id)||sources.has(source.id)||!text(source.label,8192)||!Number.isSafeInteger(source.bytes)||source.bytes<0||source.bytes>60000)throw Error('Invalid accepted evidence coverage');sources.add(source.id);}
 }
 claim(c.purpose);c.priorities.forEach(claim);for(const f of c.files){for(const k of ['what','purpose','placement','watchFor'])claim(f[k]);if(f.flows!==undefined){if(!Array.isArray(f.flows)||f.flows.length>8)throw Error('Invalid accepted flows');f.flows.forEach(claim);}if(f.requirements!==undefined){if(!Array.isArray(f.requirements)||f.requirements.length>6)throw Error('Invalid accepted requirements');f.requirements.forEach(claim);}if(f.risks!==undefined){if(!Array.isArray(f.risks)||f.risks.length>6)throw Error('Invalid accepted risks');for(const r of f.risks){if(!r||!riskSeverities.includes(r.severity))throw Error('Invalid accepted risk');const {severity:_s,...rest}=r;claim(rest);}}}
}
/** Single owned private JSON per stable native root/comparison, serialized publication + compensating rollback. */
export class GenerationStore {
 private queue:Promise<unknown>=Promise.resolve();
 private constructor(readonly directory:string,private key:string,private identity:{dev:number;ino:number}){}
 static async open(userData:string,root:string,comparison:unknown,guard:()=>void){
  const data=await noLinks(resolve(userData)),repository=await noLinks(resolve(root));guard();if(inside(repository,data))throw Error('Context store must be outside checkout');
  const directory=join(data,'context-generation');await fs.mkdir(directory,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e});guard();await noLinks(directory);const info=await fs.lstat(directory);guard();if(!info.isDirectory()||process.platform!=='win32'&&(info.mode&0o077))throw Error('Context store is not private');
  return new GenerationStore(directory,hash(JSON.stringify([repository,comparison])),info);
 }
 markdownPath(markdown:string){return join(this.directory,this.key+'-'+hash(markdown)+'.md');}
 private async check(guard:()=>void){guard();await noLinks(this.directory);const s=await fs.lstat(this.directory);guard();if(s.dev!==this.identity.dev||s.ino!==this.identity.ino)throw Error('Context storage changed');}
 /** Saves replace the file atomically, so a read that overlaps one sees the old file vanish mid-check. Retry that case briefly. */
 async read(scope:ContextScope,guard:()=>void):Promise<GeneratedContext|null>{
  for(let attempt=0;;attempt++){try{return await this.readOnce(scope,guard);}catch(error){if(attempt>=5||(error as {code?:string})?.code!=='stale')throw error;guard();await new Promise(resolve=>setTimeout(resolve,25*(attempt+1)));}}
 }
 private async readOnce(scope:ContextScope,guard:()=>void):Promise<GeneratedContext|null>{
  await this.check(guard);try{const info=await fs.lstat(join(this.directory,this.key+'.json'));guard();if(process.platform!=='win32'&&(info.mode&0o077))throw Error('Accepted context is not private');const value=JSON.parse((await readText(this.directory,this.key+'.json',MAX,guard,{root:this.identity,file:info})).text);validate(value);if(value.markdown){if(value.markdownLocation!==this.markdownPath(value.markdown))throw Error('Invalid Markdown location');const info=await fs.lstat(value.markdownLocation).catch(()=>{throw Error('Saved Markdown is missing or unavailable; restore it or explicitly regenerate context');});guard();if(process.platform!=='win32'&&(info.mode&0o077))throw Error('Saved Markdown is not private');const markdown=await readText(this.directory,value.markdownLocation.slice(this.directory.length+1),120000,guard,{root:this.identity,file:info});if(markdown.text!==value.markdown)throw Error('Saved Markdown differs from accepted briefing');}guard();return {...value,scope:structuredClone(scope),selection:{...value.selection,scope:structuredClone(scope)}}}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e}
 }
 write(value:GeneratedContext,guard:()=>void):Promise<void>{const next=this.queue.then(()=>this.publish(value,guard));this.queue=next.catch(()=>{});return next;}
 private async publish(value:GeneratedContext,guard:()=>void){
  validate(value);await this.check(guard);
  if(!value.markdown){const before=await this.read(value.scope,guard);await this.publishJson(value,guard);if(before?.markdown&&before.markdownLocation===this.markdownPath(before.markdown))await fs.unlink(before.markdownLocation).catch(()=>{});return;}
  const target=this.markdownPath(value.markdown);
  if(value.markdownLocation!==target)throw Error('Invalid Markdown publication location');
  const before=await this.read(value.scope,guard);
  let created=false;let identity:{dev:number;ino:number}|undefined;
  try{
   try{const h=await fs.open(target,'wx',0o600);created=true;try{identity=await h.stat();await h.writeFile(value.markdown);await h.sync();}finally{await h.close();}}
   catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;const info=await fs.lstat(target);if(process.platform!=='win32'&&(info.mode&0o077))throw Error('Markdown cache is not private');const existing=await readText(this.directory,target.slice(this.directory.length+1),120000,guard,{root:this.identity,file:info});if(existing.text!==value.markdown)throw Error('Markdown cache identity conflict');}
   await this.check(guard);await this.publishJson(value,guard);
  }catch(error){if(created&&identity){const s=await fs.lstat(target).catch(()=>null);if(s?.dev===identity.dev&&s?.ino===identity.ino)await fs.unlink(target);}throw error;}
  // One Markdown per comparison, reused across file cache additions. Remove only our previous content-addressed path.
  if(before?.markdown&&before.markdown!==value.markdown&&before.markdownLocation===this.markdownPath(before.markdown))await fs.unlink(before.markdownLocation).catch(()=>{});
 }
 private async publishJson(value:GeneratedContext,guard:()=>void){
  validate(value);const body=JSON.stringify(value);if(Buffer.byteLength(body)>MAX)throw Error('Accepted context too large');await this.check(guard);
  const target=join(this.directory,this.key+'.json');let previous:string|null=null;
  try{previous=(await readText(this.directory,this.key+'.json',MAX,guard,{root:this.identity})).text}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
  const temp=join(this.directory,'pending-'+randomUUID()+'.json');let owned=false,published=false;let identity:{dev:number;ino:number}|null=null;
  try{const h=await fs.open(temp,'wx',0o600);owned=true;try{guard();await h.writeFile(body);await h.sync();identity=await h.stat()}finally{await h.close()}
   await withFileLockRetry(async()=>{
    await this.check(guard);try{await noLinks(target)}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}guard();await fs.rename(temp,target);
   },guard);
   published=true;
   await syncDirectory(this.directory);await this.check(guard);
  }catch(error){if(published){const s=await fs.lstat(target).catch(()=>null);if(s&&identity&&s.dev===identity.dev&&s.ino===identity.ino&&(await readText(this.directory,this.key+'.json',MAX,()=>{},{root:this.identity})).text===body){if(previous===null)await fs.unlink(target);else{const undo=join(this.directory,'rollback-'+randomUUID()+'.json');let undoOwned=false;try{await fs.writeFile(undo,previous,{flag:'wx',mode:0o600});undoOwned=true;await fs.rename(undo,target);undoOwned=false}finally{if(undoOwned)await fs.rm(undo,{force:true})}}}}throw error;
  }finally{if(owned&&!published)await fs.rm(temp,{force:true})}
 }
}
