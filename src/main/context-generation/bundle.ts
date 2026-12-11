import {createHash} from 'node:crypto';
import type {ContextScope} from '../../shared/context-workspace';
import type {GenerationSelection,GenerationInventory} from '../../shared/context-generation';
import type {GenerationBundle} from './service';
import {relativePath} from '../context/io';
interface BundleOptions {
 /** Native-owned immutable current comparison; paths come from repository snapshot, not IPC. */
 current():{scope:ContextScope;label:string;paths:string[];excludedPaths?:string[]}|null;
 /** Must read the comparison's exact revision (or safe current worktree), never arbitrary renderer paths. */
 readCode(path:string,signal:AbortSignal):Promise<string>;
 /** Main-owned version identity (pinned revisions or guarded live metadata), shared across targets. */
 comparisonIdentity?(signal:AbortSignal):Promise<string>;
 codeProvenance?(path:string):NonNullable<GenerationBundle["files"][number]["provenance"]>;
 /** Already retrieved main-owned snapshots only. No fetch/connect/discover side effect. */
 sources():{id:string;label:string;body:string}[];
 background():string;
}
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const same=(a:ContextScope,b:ContextScope)=>a.repositoryToken===b.repositoryToken&&a.comparisonToken===b.comparisonToken;
export const eligibleGenerationPath=(path:string)=>relativePath(path)&&!/(^|[/.])(?:secrets?|credentials?|tokens?|private[-_]?keys?|id_rsa|id_ed25519)([/.]|$)/i.test(path)&&!/(^|\/)(bin|obj|build|coverage|vendor|generated)(\/|$)/i.test(path)&&!/(\.g|\.generated|\.min)\./i.test(path)&&/\.(cs|ts|tsx|js|jsx|mjs|cjs|py|rs|go|java|kt|swift|rb|php|cpp|cc|c|h|vue|svelte|html|css|scss|sql)$/i.test(path);
export function createBundleReader(options:BundleOptions){
 async function capture(selection:GenerationSelection,signal:AbortSignal):Promise<GenerationBundle>{
  const current=options.current();if(!current||!same(current.scope,selection.scope))throw Error('Context scope is stale');
  const identity=JSON.stringify(current);const check=()=>{if(signal.aborted)throw Error('Generation cancelled');if(JSON.stringify(options.current())!==identity)throw Error('Context scope is stale');};check();
  if(selection.sourceIds.length>24||new Set(selection.sourceIds).size!==selection.sourceIds.length)throw Error('Invalid selected sources');
  const available=options.sources();if(new Set(available.map(s=>s.id)).size!==available.length)throw Error('Provided Context source identities overlap; refresh or remove conflicting evidence');if(selection.allSources&&available.length>24)throw Error('All provided evidence exceeds 24 sources; consolidate or remove sources before analysis');const sources=(selection.allSources?available.map(s=>s.id):selection.sourceIds).map(id=>{const source=available.find(s=>s.id===id);if(!source)throw Error('Selected source has not been retrieved');return {id:source.id,label:source.label,body:source.body};});
  const background=selection.includeBackground?options.background():'';let bytes=Buffer.byteLength(background)+sources.reduce((n,s)=>n+Buffer.byteLength(s.body),0);
  if(Buffer.byteLength(JSON.stringify({sources,background}))>140000)throw Error('All provided evidence exceeds encoded input bounds; consolidate or remove sources before analysis');
  if(bytes>120000||background.length>40000||sources.some(s=>Buffer.byteLength(s.body)>60000))throw Error('Selected evidence exceeds analysis bounds; choose fewer sources');
  if(current.paths.length>4096)throw Error('Comparison exceeds the 4096-path global inventory bound');
  const paths=[...new Set(current.paths)].filter(p=>eligibleGenerationPath(p)&&!current.excludedPaths?.includes(p));const skippedFiles=[...new Set(current.paths)].filter(p=>!paths.includes(p)).map(path=>({path,reason:'Excluded from model input: unsupported, sensitive, binary or generated content'}));if(paths.length>1024)throw Error('Comparison exceeds the 1024-file global analysis bound; choose a smaller revision range. No files were silently dropped');paths.sort();
  const comparisonIdentity=await options.comparisonIdentity?.(signal);check();
  const capturedPaths=comparisonIdentity&&selection.purpose==='file'?paths.filter(p=>p===selection.targetFile):paths;
  const files:GenerationBundle['files']=[];
  for(const path of capturedPaths){check();let body:string;try{body=await options.readCode(path,signal);}catch(error){check();if(error instanceof Error&&/exceeds 32000 byte bound|exceeds.*(?:limit|bound)|too large/i.test(error.message)){skippedFiles.push({path,reason:'Excluded from code analysis: exceeds 32000-byte per-file bound. Narrow the comparison or review this file manually.'});continue;}throw error;}check();const size=Buffer.byteLength(body);if(size>32000){skippedFiles.push({path,reason:'Excluded from code analysis: exceeds 32000-byte per-file bound. Review manually.'});continue;}bytes+=size;if(bytes>8000000)throw Error('Comparison exceeds 8MB global input bound; choose a smaller revision range. No silent truncation');if(/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(body))throw Error('Code is not bounded UTF-8 text; narrow the comparison');files.push({path,body,startLine:1,...(options.codeProvenance?{provenance:options.codeProvenance(path)}:{})});}
  check();if(comparisonIdentity!==undefined&&await options.comparisonIdentity!(signal)!==comparisonIdentity)throw Error('Comparison code identity changed during capture');check();const content={scope:structuredClone(current.scope),label:current.label,files,sources,background,skippedFiles};return {...content,fingerprint:hash(JSON.stringify(comparisonIdentity?{comparisonIdentity,label:current.label,sources,background}:{label:current.label,files,sources,background,skippedFiles}))};
 }
 return {capture,async describe(selection:GenerationSelection):Promise<GenerationInventory>{const bundle=await capture(selection,new AbortController().signal);return {scope:bundle.scope,label:bundle.label,fingerprint:bundle.fingerprint,skippedFiles:bundle.skippedFiles,files:bundle.files.map(f=>({path:f.path,...(f.provenance?{provenance:f.provenance}:{}),lines:f.body.split('\n').length,bytes:Buffer.byteLength(f.body)})),sources:bundle.sources.map(s=>({id:s.id,label:s.label,bytes:Buffer.byteLength(s.body)})),backgroundBytes:Buffer.byteLength(bundle.background)};}};
}
