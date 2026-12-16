import {isAbsolute,relative,resolve,sep} from 'node:path';
import {commandLine,commandName} from './diagnostics';

const controls=/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;
const credentialLike=/\b(?:bearer\s+|(?:api[_-]?key|token|password|secret|authorization)\s*[:=]|(?:sk|ghp|github_pat|xox[baprs])[-_]|AKIA[A-Z0-9]{16})/i;
const compact=(value:string,limit=140)=>value.length>limit?value.slice(0,limit-1)+'…':value;
const readOptions=new Set(['-n','--lines','-c','--bytes']);
const sedOptions=new Set(['-e','--expression','-f','--file']);
const flagOnly=new Set<string>();
const searchOptions=new Set(['-g','--glob','--iglob','-t','--type','-T','--type-not','-e','--regexp','-f','--file','-m','--max-count','-A','-B','-C','--after-context','--before-context','--context','--max-depth']);
const gitActions=new Set(['status','diff','show','log','branch','ls-files','rev-parse','describe','blame','grep']);
const buildActions=new Set(['build','check','lint','restore','test','typecheck','format','verify','compile']);

export function workspacePath(root:string,value:unknown,cwd=root):string|undefined{
 if(typeof value!=='string'||!value||value.length>4096||controls.test(value)||credentialLike.test(value)||/^[a-z][a-z0-9+.-]*:\/\//i.test(value))return;
 const path=relative(root,resolve(cwd,value));
 if(path==='..'||path.startsWith('..'+sep)||isAbsolute(path))return;
 return compact(path||'.');
}

function paths(root:string,values:readonly string[],cwd:string):string|undefined{
 const found=values.filter(value=>!value.startsWith('-')&&!/[$`<>]/.test(value))
  .map(value=>workspacePath(root,value,cwd)).filter((path):path is string=>!!path);
 if(!found.length)return;
 return compact(found.slice(0,2).join(', ')+(found.length>2?` +${found.length-2} more`:''));
}

export function searchDetail(root:string,pattern:unknown,path?:unknown):string|undefined{
 const target=workspacePath(root,path);
 return joinDetail(searchTerm(pattern),target);
}

function searchTerm(value:unknown):string|undefined{
 if(typeof value!=='string'||!value.trim()||controls.test(value)||credentialLike.test(value)||/:\/\/|`/.test(value))return;
 return `“${compact(value,80)}”`;
}

function joinDetail(term:string|undefined,target:string|undefined):string|undefined{
 return term&&target?compact(`${term} in ${target}`):term??target;
}

// Inspect the first shell command for display. Shell expansions and scripts are
// never evaluated, and operators end the preview before the next command.
function words(value:string):string[]{
 const word=/[ \t]*((?:'[^']*'|"(?:\\.|[^"\\])*"|\\[^\r\n]|[^\s'"\\;&|<>()])+)/gy;
 const args:string[]=[];
 let match:RegExpExecArray|null;
 while(args.length<48&&(match=word.exec(value))){
  args.push(match[1].replace(/'([^']*)'|"((?:\\.|[^"\\])*)"|\\(.)/g,(_token,single,double,escaped)=>single??double?.replace(/\\(["\\])/g,'$1')??escaped));
 }
 return args;
}

function operands(args:readonly string[],withValue:ReadonlySet<string>){
 const options=new Map<string,string>();
 const values:string[]=[];
 for(let i=0;i<args.length;i++){
  const arg=args[i];
  if(arg==='--'){values.push(...args.slice(i+1));break;}
  if(!arg.startsWith('-')||arg==='-'){values.push(arg);continue;}
  const [name,inline]=arg.startsWith('--')?arg.split(/=(.*)/s,2):[arg];
  if(withValue.has(name))options.set(name,inline??args[++i]??'');
 }
 return {options,values};
}

export function describeCommand(root:string,raw:unknown):{label:string;detail?:string}|undefined{
 if(typeof raw!=='string'||!raw)return;
 const args=words(commandLine(raw).slice(0,4096));
 const executable=args.findIndex(arg=>!/^\w+=/.test(arg));
 if(executable<0)return;
 return describeInvocation(root,root,args[executable],args.slice(executable+1));
}

export function describeInvocation(root:string,cwd:string,executable:string,args:readonly string[]):{label:string;detail?:string}{
 const command=commandName(executable);
 if(command==='rg'||command==='grep'){
  const {options,values}=operands(args,searchOptions);
  const glob=searchTerm(options.get('-g')??options.get('--glob')??options.get('--iglob'));
  if(args.includes('--files'))return {label:'Find files',detail:joinDetail(glob,paths(root,values,cwd))??command};
  const pattern=options.get('-e')??options.get('--regexp');
  const hasPattern=pattern!==undefined||options.has('-f')||options.has('--file');
  const target=paths(root,hasPattern?values:values.slice(1),cwd);
  return {label:'Search files',detail:joinDetail(searchTerm(pattern??(hasPattern?undefined:values[0])),target)??glob??command};
 }
 if(command==='cat'||command==='head'||command==='tail'||command==='sed'){
  const {options,values}=operands(args,command==='sed'?sedOptions:command==='cat'?flagOnly:readOptions);
  const inlineScript=options.get('-e')??options.get('--expression');
  const script=command==='sed'?(inlineScript??values[0]):undefined;
  const files=command==='sed'&&inlineScript===undefined?values.slice(1):values;
  const target=paths(root,files,cwd);
  const range=script&&/^(\d+),(\d+)p$/.exec(script);
  const readOnlySed=script&&/^(?:\d+(?:,\d+)?|\$)?p$/.test(script)&&!options.has('-f')&&!options.has('--file')&&!args.some(arg=>/^(-i|--in-place)/.test(arg));
  if(target&&(command!=='sed'||readOnlySed))return {label:'Read files',detail:range?compact(`${target} · lines ${range[1]}–${range[2]}`):target};
 }
 if(command==='git'){
  const action=args[0];
  if(gitActions.has(action)){
   const targets=args.includes('--')?paths(root,args.slice(args.indexOf('--')+1),cwd):undefined;
   return {label:'Run Git',detail:compact([`git ${action}`,targets].filter(Boolean).join(' · '))};
  }
 }
 if(command){
  const action=args[0]==='run'?args[1]:args[0];
  const build=buildActions.has(action);
  const targets=args.filter(arg=>/\.(?:[cm]?[jt]sx?|csproj|slnx?|py|go|rs)$/i.test(arg));
  const target=build||command==='node'||command==='pytest'?paths(root,targets,cwd):undefined;
  const invocation=build?`${command} ${args[0]==='run'?'run ':''}${action}`:command;
  return {label:'Run command',detail:compact([invocation,target].filter(Boolean).join(' · '))};
 }
 return {label:'Run command'};
}
