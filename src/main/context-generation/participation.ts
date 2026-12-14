import {execFile} from 'node:child_process';
import type {FileParticipation,FileReference,RelatedDoc} from '../../shared/context-generation';
import {referenceKind,fileKind} from '../../shared/file-kind';
export {referenceKind,fileKind};

/**
 * How changed files take part in the repository, found locally with one `git grep` (no model call):
 * - usedBy: other files that mention the types a changed file declares, grouped by what they are (use case, endpoint, test…);
 * - uses: the declarations of the dependencies a changed file receives (constructor parameters, injected fields).
 */
const MAX_NAMES=400,MAX_PER_FILE=24,MAX_OUTPUT=48*1024*1024;
const GENERIC=new Set(['Program','Startup','Module','Options','Settings','Result','Request','Response','Constants','Extensions','Helpers','Utils','Index','Common','Base','Error','Errors','Value','Values','Item','Items','Data','Model','Models','Type','Types','Config','Context','Service','Handler','Command','Query','Entity','Test','Tests']);
const SOURCE=/\.(cs|ts|tsx|js|jsx|mjs|cjs|py|go|java|kt|swift|rs|php|rb|vue|svelte)$/i;

/** Type names a file declares; used to find who uses it. */
export function declaredTypes(path:string,body:string):string[]{
 const names=new Set<string>();
 const pattern=/\.cs$/i.test(path)?/^\s*(?:(?:public|internal|private|protected|sealed|static|abstract|partial|readonly|file)\s+)*(?:class|record|interface|struct|enum)\s+([A-Za-z_]\w*)/gm
  :/\.(ts|tsx|js|jsx|mjs|cjs|vue|svelte)$/i.test(path)?/^\s*export\s+(?:default\s+)?(?:abstract\s+)?(?:class|interface|enum|type|function|const)\s+([A-Za-z_$][\w$]*)/gm
  :/\.py$/i.test(path)?/^(?:class|def)\s+([A-Za-z_]\w*)/gm
  :/\.go$/i.test(path)?/^type\s+([A-Za-z_]\w*)\s+(?:struct|interface)/gm
  :/^\s*(?:(?:public|private|protected|internal|open|abstract|final|data|static|pub)\s+)*(?:class|interface|enum|struct|trait|object)\s+([A-Za-z_]\w*)/gm;
 for(const m of body.matchAll(pattern))if(m[1].length>=4&&!GENERIC.has(m[1]))names.add(m[1]);
 // Callers usually depend on a type's own interface (Foo implements IFoo): count those uses too.
 for(const name of [...names])if(new RegExp(`\\bI${name}\\b`).test(body))names.add(`I${name}`);
 return [...names].slice(0,12);
}

/** Types a file depends on through its constructor or injected fields. */
export function injectedTypes(path:string,body:string):string[]{
 const names=new Set<string>();
 if(/\.cs$/i.test(path)){
  // Primary constructors and constructors: "(IFoo foo, Bar bar)" right after a type or constructor name.
  for(const m of body.matchAll(/\b(?:class|record|struct)\s+\w+(?:<[^>]*>)?\s*\(([^)]*)\)|\b(?:public|internal|protected)\s+([A-Z]\w*)\s*\(([^)]*)\)\s*(?::|\{|$)/gm)){
   const params=m[1]??m[3]??'';for(const p of params.split(','))for(const t of p.matchAll(/\b([A-Z]\w{3,})(?:<[^>]*>)?\??\s+\w+\s*$/g))names.add(t[1]);}
  for(const m of body.matchAll(/^\s*(?:private|protected)\s+(?:readonly\s+)?([A-Z]\w{3,})(?:<[^>]*>)?\s+_?\w+\s*;/gm))names.add(m[1]);
 }else if(/\.(ts|tsx)$/i.test(path)){
  for(const m of body.matchAll(/(?:private|protected|public)\s+(?:readonly\s+)?\w+\s*:\s*([A-Z]\w{3,})/g))names.add(m[1]);
  for(const m of body.matchAll(/inject\(\s*([A-Z]\w{3,})/g))names.add(m[1]);
 }
 for(const g of GENERIC)names.delete(g);
 for(const own of declaredTypes(path,body))names.delete(own);
 return [...names].filter(n=>!/^(String|Int\d*|Task|List|IList|IEnumerable|ICollection|IReadOnlyList|Dictionary|Func|Action|CancellationToken|ILogger|IOptions|Guid|DateTime|DateTimeOffset|Promise|Observable|Array|Record|Map|Set)$/.test(n)).slice(0,16);
}


type Grep=(args:string[],signal:AbortSignal)=>Promise<string>;
export const gitGrep=(root:string):Grep=>(args,signal)=>new Promise((resolve,reject)=>{
 execFile('git',['-c','core.quotePath=false','grep','--untracked','-I','-n','--no-color',...args],{cwd:root,encoding:'utf8',maxBuffer:MAX_OUTPUT,timeout:15000,signal,windowsHide:true,
  env:{...Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('GIT_'))),GIT_NO_REPLACE_OBJECTS:'1'}},
  (error,stdout)=>{if(error&&(error as any).code===1){resolve('');return;}if(error&&!stdout){reject(error);return;}resolve(stdout);});
});

const parse=(out:string)=>out.split('\n').flatMap(line=>{const m=/^(.+?):(\d+):(.*)$/.exec(line);return m?[{path:m[1],line:Number(m[2]),text:m[3]}]:[];});
const wordIn=(names:string[],text:string)=>names.find(n=>new RegExp(`(^|[^\\w$])${n.replace(/\$/g,'\\$')}([^\\w$]|$)`).test(text));
const relativeOk=(path:string)=>!!path&&!path.startsWith('/')&&!path.split('/').includes('..')&&SOURCE.test(path);

/** Builds participation for every changed source file with at most two git grep runs. */
export async function participation(files:{path:string;body:string}[],grep:Grep,signal:AbortSignal):Promise<Record<string,FileParticipation>>{
 const sources=files.filter(f=>SOURCE.test(f.path));
 const declared=new Map(sources.map(f=>[f.path,declaredTypes(f.path,f.body)]));
 const injected=new Map(sources.map(f=>[f.path,injectedTypes(f.path,f.body)]));
 const owners=new Map<string,string[]>();for(const [path,names] of declared)for(const n of names)owners.set(n,[...(owners.get(n)??[]),path]);
 const result:Record<string,FileParticipation>={};for(const f of sources)result[f.path]={usedBy:[],uses:[]};

 // 1. Who mentions the declared types (fixed-string, whole word).
 const names=[...owners.keys()].slice(0,MAX_NAMES);
 if(names.length){
  const out=await grep(['-w','-F',...names.flatMap(n=>['-e',n]),'--',...['*.cs','*.ts','*.tsx','*.js','*.jsx','*.py','*.go','*.java','*.kt','*.vue','*.svelte','*.php','*.rb','*.rs','*.swift']],signal);
  const seen=new Set<string>();
  for(const hit of parse(out)){if(!relativeOk(hit.path)||/^\s*(using|import)\b/.test(hit.text))continue;
   const name=wordIn(names,hit.text);if(!name)continue;
   for(const owner of owners.get(name)??[]){if(owner===hit.path)continue;const key=owner+'\0'+hit.path;if(seen.has(key))continue;
    if(result[owner].usedBy.length>=MAX_PER_FILE)continue;seen.add(key);
    const declares=new RegExp(`\\b(?:interface|class|record)\\s+${name}\\b`).test(hit.text);
    result[owner].usedBy.push({path:hit.path,line:hit.line,name:hit.path.split('/').pop()!,kind:declares?'Implements':referenceKind(hit.path)});}}
 }

 // 2. Where injected dependencies are declared.
 const wanted=[...new Set([...injected.values()].flat())].slice(0,MAX_NAMES);
 if(wanted.length){
  const out=await grep(['-E','-e',`(class|interface|record|struct|type|enum)[[:space:]]+(${wanted.join('|')})([^[:alnum:]_]|$)`,'--','*.cs','*.ts','*.tsx','*.java','*.kt'],signal);
  const declaredAt=new Map<string,FileReference>();
  for(const hit of parse(out)){if(!relativeOk(hit.path))continue;const m=/\b(?:class|interface|record|struct|type|enum)\s+(\w+)/.exec(hit.text);if(m&&wanted.includes(m[1])&&!declaredAt.has(m[1]))declaredAt.set(m[1],{path:hit.path,line:hit.line,name:m[1],kind:referenceKind(hit.path)});}
  for(const [path,deps] of injected)for(const d of deps){const at=declaredAt.get(d);if(at&&at.path!==path)result[path].uses.push(at);}
 }
 const order=['Implements','Use cases','Endpoints','Consumers & jobs','Services','Validators','Data access','Mappings','Models & contracts','UI','Registration','Other','Tests'];
 for(const value of Object.values(result))value.usedBy.sort((a,b)=>order.indexOf(a.kind)-order.indexOf(b.kind)||a.path.localeCompare(b.path));
 return result;
}

/** Sources that mention a file's declared types or its file name, with the first mentioning line as excerpt. */
export function relatedDocs(files:{path:string;body:string}[],sources:{id:string;label:string;body:string}[]):Record<string,RelatedDoc[]>{
 const result:Record<string,RelatedDoc[]>={};
 const docs=sources.filter(s=>s.body&&s.body.trim()).map(s=>({...s,lines:s.body.split(/\r?\n/)}));
 for(const file of files){
  const stem=file.path.split('/').pop()!.replace(/\.[^.]+$/,'');
  const names=[...new Set([...declaredTypes(file.path,file.body),...(stem.length>=6&&!GENERIC.has(stem)?[stem]:[])])].filter(n=>n.length>=6);
  if(!names.length)continue;
  const patterns=names.map(n=>({n,re:new RegExp(`(^|[^\\w$])${n.replace(/\$/g,'\\$')}([^\\w$]|$)`)}));
  const found:RelatedDoc[]=[];
  for(const doc of docs){let hits=0,first:{name:string;line:string}|null=null;
   for(const line of doc.lines){for(const {n,re} of patterns)if(re.test(line)){hits++;first??={name:n,line};break;}}
   if(first)found.push({id:doc.id,label:doc.label,name:first.name,excerpt:first.line.replace(/\s+/g,' ').trim().slice(0,220),hits});}
  if(found.length)result[file.path]=found.sort((a,b)=>b.hits-a.hits).slice(0,6);
 }
 return result;
}

