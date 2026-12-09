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
 codeProvenance?(path:string):NonNullable<GenerationBundle["files"][number]["provenance"]>;
 /** Already retrieved main-owned snapshots only. No fetch/connect/discover side effect. */
 sources():{id:string;label:string;body:string}[];
 background():string;
}
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const same=(a:ContextScope,b:ContextScope)=>a.repositoryToken===b.repositoryToken&&a.comparisonToken===b.comparisonToken;
const eligible=(path:string)=>relativePath(path)&&!/(^|[/.])(?:secrets?|credentials?|tokens?|private[-_]?keys?|id_rsa|id_ed25519)([/.]|$)/i.test(path)&&!/(^|\/)(bin|obj|build|coverage|vendor|generated)(\/|$)/i.test(path)&&!/(\.g|\.generated|\.min)\./i.test(path)&&/\.(cs|ts|tsx|js|jsx|mjs|cjs|py|rs|go|java|kt|swift|rb|php|cpp|cc|c|h|vue|svelte|html|css|scss|sql)$/i.test(path);
export function createBundleReader(options:BundleOptions){
 async function capture(selection:GenerationSelection,signal:AbortSignal):Promise<GenerationBundle>{
  const current=options.current();if(!current||!same(current.scope,selection.scope))throw Error('Context scope is stale');
  const identity=JSON.stringify(current);const check=()=>{if(signal.aborted)throw Error('Generation cancelled');if(JSON.stringify(options.current())!==identity)throw Error('Context scope is stale');};check();
  if(selection.sourceIds.length>24||new Set(selection.sourceIds).size!==selection.sourceIds.length)throw Error('Invalid selected sources');
  const available=options.sources();const sources=selection.sourceIds.map(id=>{const source=available.find(s=>s.id===id);if(!source)throw Error('Selected source has not been retrieved');return {id:source.id,label:source.label,body:source.body};});
  const background=selection.includeBackground?options.background():'';let bytes=Buffer.byteLength(background)+sources.reduce((n,s)=>n+Buffer.byteLength(s.body),0);
  if(bytes>120000||background.length>40000||sources.some(s=>Buffer.byteLength(s.body)>60000))throw Error('Selected evidence exceeds analysis bounds; choose fewer sources');
  const paths=[...new Set(current.paths)].filter(p=>eligible(p)&&!current.excludedPaths?.includes(p));const skippedFiles=[...new Set(current.paths)].filter(p=>!paths.includes(p)).map(path=>({path,reason:'Excluded from model input: unsupported, sensitive, binary or generated content'}));if(paths.length>80)throw Error('Comparison exceeds 80 eligible code files; narrow the comparison before analysis');
  const files:GenerationBundle['files']=[];
  for(const path of paths){check();const body=await options.readCode(path,signal);check();const size=Buffer.byteLength(body);bytes+=size;if(size>32000||bytes>180000||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(body))throw Error('Code exceeds bounded UTF-8 text analysis scope; narrow the comparison');files.push({path,body,startLine:1,...(options.codeProvenance?{provenance:options.codeProvenance(path)}:{})});}
  check();const content={scope:structuredClone(current.scope),label:current.label,files,sources,background,skippedFiles};return {...content,fingerprint:hash(JSON.stringify({label:current.label,files,sources,background}))};
 }
 return {capture,async describe(selection:GenerationSelection):Promise<GenerationInventory>{const bundle=await capture(selection,new AbortController().signal);return {scope:bundle.scope,label:bundle.label,fingerprint:bundle.fingerprint,skippedFiles:bundle.skippedFiles,files:bundle.files.map(f=>({path:f.path,...(f.provenance?{provenance:f.provenance}:{}),lines:f.body.split('\n').length,bytes:Buffer.byteLength(f.body)})),sources:bundle.sources.map(s=>({id:s.id,label:s.label,bytes:Buffer.byteLength(s.body)})),backgroundBytes:Buffer.byteLength(bundle.background)};}};
}
