import type {ContextClaim,ContextRisk,ContextRole,RiskSeverity,SemanticFile} from '../../shared/context-generation';

/** Instant, local per-file summary built from the code itself (no model call), shown until an agent explanation exists. */
export const QUICK_FACTS_NOTE='Derived from the code by Rift, not by an agent.';

interface Declaration {name:string;kind:string;line:number;doc:string|null;bases:string[]}
const MAX_SCAN_FILES=1024;

function docAbove(lines:string[],index:number):string|null{
 let i=index-1;while(i>=0&&(/^\s*(\[.*\]|@\w+.*)\s*$/.test(lines[i])))i--;
 if(i>=0&&/^\s*\/\/\//.test(lines[i])){const block:string[]=[];while(i>=0&&/^\s*\/\/\//.test(lines[i]))block.unshift(lines[i--]);const raw=block.map(l=>l.replace(/^\s*\/\/\/\s?/,'')).join(' ');const summary=raw.match(/<summary>([\s\S]*?)<\/summary>/i)?.[1]??raw;return clean(summary.replace(/<[^>]+>/g,''));}
 if(i>=0&&/\*\/\s*$/.test(lines[i])){const block:string[]=[];while(i>=0){block.unshift(lines[i]);if(/^\s*\/\*\*/.test(lines[i]))break;i--;}if(!/^\s*\/\*\*/.test(block[0]??''))return null;return clean(block.join(' ').replace(/^\s*\/\*\*|\*\/\s*$/g,'').split(/\s\*\s?/).filter(p=>!/^\s*@\w/.test(p)).join(' '));}
 if(i>=0&&/^\s*#/.test(lines[i]))return null;
 return null;
}
const clean=(s:string)=>{const v=s.replace(/\{@link\s+([^}\s]+)[^}]*\}/g,'$1').replace(/\s+/g,' ').trim();return v||null;};

function declarations(path:string,lines:string[]):Declaration[]{
 const out:Declaration[]=[];
 const patterns:[RegExp,(m:RegExpMatchArray)=>{name:string;kind:string;bases:string[]}][]=/\.cs$/i.test(path)?[
  [/^\s*(?:(?:public|internal|private|protected|sealed|static|abstract|partial|readonly|file|record)\s+)*(class|record|interface|struct|enum)\s+([A-Za-z_]\w*)[^:{]*(?::\s*([^{]+))?/,m=>({name:m[2],kind:m[1],bases:(m[3]??'').split(',').map(b=>b.trim().replace(/\s+where\s.*$/,'')).filter(Boolean)})],
  [/^\s+(?:public|internal|protected)\s+(?:(?:static|async|virtual|override|abstract|sealed|new|partial)\s+)*[\w<>[\],.?() ]+?\s+([A-Z]\w*)\s*(?:<[^>]*>)?\s*\(/,m=>({name:m[1],kind:'method',bases:[]})]
 ]:/\.(ts|tsx|js|jsx|mjs|cjs|vue|svelte)$/i.test(path)?[
  [/^\s*export\s+(?:default\s+)?(?:abstract\s+)?(class|interface|enum|type|function|const|async function)\s+([A-Za-z_$][\w$]*)(?:[^{=]*?\b(?:extends|implements)\s+([^{=]+))?/,m=>({name:m[2],kind:m[1].replace('async ',''),bases:(m[3]??'').split(/,|\bimplements\b/).map(b=>b.trim()).filter(Boolean)})],
  [/^\s+(?:public\s+|private\s+|protected\s+|static\s+|async\s+|readonly\s+)*([a-zA-Z_]\w*)\s*\([^)]*\)\s*(?::\s*[^{]+)?\{\s*$/,m=>({name:m[1],kind:'method',bases:[]})]
 ]:/\.py$/i.test(path)?[[/^(?:async\s+)?(def|class)\s+([A-Za-z_]\w*)(?:\(([^)]*)\))?/,m=>({name:m[2],kind:m[1]==='def'?'function':'class',bases:m[1]==='class'?(m[3]??'').split(',').map(b=>b.trim()).filter(Boolean):[]})]]
 :/\.go$/i.test(path)?[[/^(?:func(?:\s*\([^)]*\))?\s+([A-Za-z_]\w*)|type\s+([A-Za-z_]\w*)\s+(struct|interface))/,m=>({name:m[1]??m[2],kind:m[1]?'function':m[3],bases:[]})]]
 :/\.(java|kt|swift|rs|php|rb)$/i.test(path)?[[/^\s*(?:(?:public|private|protected|internal|open|abstract|final|data|static|pub)\s+)*(class|interface|enum|struct|trait|fun|fn|def|object)\s+([A-Za-z_]\w*)/,m=>({name:m[2],kind:m[1],bases:[]})]]:[];
 lines.forEach((line,index)=>{if(/^\s*(\/\/|\*|#)/.test(line)||/\b(?:return|if|while|for|foreach|switch|catch|new|await)\b\s*\(/.test(line.split('(')[0]+'('))return;for(const [pattern,read] of patterns){const m=line.match(pattern);if(m){const d=read(m);if(d.name&&!['constructor','if','for','while','switch','catch'].includes(d.name))out.push({...d,line:index+1,doc:docAbove(lines,index)});break;}}});
 return out.slice(0,60);
}

function role(path:string,body:string):ContextRole{
 const p=path.toLowerCase();
 if(/(^|\/)(tests?|__tests__|spec)\//.test(p)||/\.(test|spec)\.\w+$/.test(p)||/tests?\.cs$/.test(p))return 'Test';
 if(/(controller|endpoint|component|page|view|route|handler|\.html$|\.css$|\.scss$|\.vue$|\.svelte$|\.tsx$|\.jsx$)/.test(p))return 'UI / API';
 if(/(migration|repository|dbcontext|\.sql$|persistence|dal\/|data\/)/.test(p))return 'Data';
 if(/(config|settings|options|startup|program\.cs$|\.json$|\.ya?ml$|module\.ts$)/.test(p))return 'Config';
 if(/(contract|interface|\/i[A-Z]\w+\.cs$|dto|\.d\.ts$|shared\/)/i.test(path))return 'Contract';
 if(/(model|entity|entities|domain|types?\.ts$)/.test(p))return 'Model';
 if(/(service|usecase|manager|provider|worker|handler|job|client)/.test(p)||/\bclass\b/.test(body))return 'Service';
 return 'Other';
}

const base=(path:string)=>path.split('/').pop()!.replace(/\.[^.]+$/,'').replace(/\.(test|spec)$/,'');
const claim=(text:string,lines:number[],path:string,extra?:string):ContextClaim=>({text:text.slice(0,600),evidence:lines.filter(n=>Number.isSafeInteger(n)&&n>=1).slice(0,2).map(line=>({path,line})),uncertainty:extra??null});
const list=(items:string[],max=6)=>items.length>max?`${items.slice(0,max).join(', ')} and ${items.length-max} more`:items.join(', ');

/** Builds instant summaries for every supplied file. Bodies are already bounded by the capture. */
export function quickFacts(files:{path:string;body:string}[],briefing?:string):SemanticFile[]{
 const scan=files.slice(0,MAX_SCAN_FILES);
 const decls=new Map(scan.map(f=>[f.path,declarations(f.path,f.body.split('\n'))]));
 const briefingLines=(briefing??'').split('\n').map(l=>l.replace(/^[\s#>*-]+/,'').trim()).filter(Boolean);
 return scan.map(file=>{
  const lines=file.body.split('\n'),own=decls.get(file.path)!,types=own.filter(d=>d.kind!=='method'),methods=own.filter(d=>d.kind==='method');
  const name=base(file.path);const names=[...new Set([name,...types.map(t=>t.name)])].filter(n=>n.length>=3);
  // Who uses it: other changed files that mention its types or import it by file name.
  const users=scan.length>400?[]:scan.filter(o=>o.path!==file.path&&names.some(n=>new RegExp(`\\b${n.replace(/[$]/g,'\\$')}\\b`).test(o.body)));
  const imports=lines.map((l,i)=>({l,i:i+1})).filter(x=>/^\s*(import\s.+from\s+['"]|using\s+[\w.]+;|from\s+[\w.]+\s+import\s|import\s+[\w.]+)/.test(x.l));
  const kind=role(file.path,file.body);
  const primary=types[0];
  const whatParts=[types.length?`Declares ${list(types.map(t=>`${t.kind} ${t.name}${t.bases.length?` (${list(t.bases,3)})`:''}`),4)}`:own.length?`Defines ${list(own.map(d=>d.name))}`:`${lines.length}-line ${file.path.split('.').pop()} file`];
  if(methods.length)whatParts.push(`members: ${list(methods.map(m=>m.name))}`);
  const doc=own.find(d=>d.doc)?.doc;
  const mention=briefingLines.find(l=>l.includes(file.path)||names.some(n=>l.includes(n)));
  const purposeText=doc?`Documented as: ${doc}`:mention?`Briefing: ${mention}`:'No doc comment; the purpose is not stated in the code.';
  const dir=file.path.includes('/')?file.path.slice(0,file.path.lastIndexOf('/')):'(repository root)';
  const placement=`In ${dir} (${kind}). ${users.length?`Used by ${list(users.map(u=>u.path.split('/').pop()!),4)} in this change.`:'Not referenced by other changed files.'}${imports.length?` Imports ${imports.length} module${imports.length===1?'':'s'}.`:''}`;
  // Only concrete findings with a line to point at; no generic advice.
  const risks:ContextRisk[]=[];
  const at=(pattern:RegExp)=>lines.map((l,i)=>pattern.test(l)?i+1:0).filter(Boolean);
  const add=(severity:RiskSeverity,text:string,found:number[])=>{if(found.length)risks.push({...claim(`${text}${found.length>1?` (${found.length} places)`:''}`,found,file.path),severity});};
  add('high','Throws NotImplemented: this path fails at runtime',at(/\b(NotImplementedException|throw new Error\(['"]not implemented)/i));
  add('medium','Empty catch block swallows errors',lines.map((l,i)=>/\bcatch\b[^{]*\{\s*\}/.test(l)||/\bcatch\b[^{]*\{\s*$/.test(l)&&/^\s*\}\s*$/.test(lines[i+1]??'')?i+1:0).filter(Boolean));
  add('medium','Blocks on async work (.Result / .Wait())',kind==='Test'?[]:at(/\.(Result|Wait\(\))\s*[;),]/));
  add('low','Leftover TODO/FIXME marker',at(/\b(TODO|FIXME|HACK|XXX)\b/));
  return {path:file.path,role:kind,
   what:claim(whatParts.join('; ')+'.',[primary?.line??0,methods[0]?.line??0],file.path),
   purpose:claim(purposeText,[own.find(d=>d.doc)?.line??0],file.path,mention&&!doc?'Quoted from the generated briefing.':undefined),
   placement:claim(placement,[imports[0]?.i??0],file.path),
   watchFor:risks[0]?{text:risks[0].text,evidence:risks[0].evidence,uncertainty:null}:claim('No risk signals found by local checks.',[],file.path),
   flows:[],risks};
 });
}
