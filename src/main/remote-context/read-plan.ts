import type {Tool} from '@modelcontextprotocol/client';
import {fault} from './driver-io';
export interface Source {family:'confluence'|'azure-devops';url:string;origin:string;id?:string;tiny?:string;org?:string;project?:string;wiki?:string;pagePath?:string;kind:'page'|'workitem'|'wiki'}
export function parseSource(value:string):Source {
 let u:URL;try{u=new URL(value);}catch{throw fault('invalid');}
 if(u.protocol!=='https:'||u.username||u.password||u.hash||value.length>4096||/[\s\\]/.test(value)||/%(?:2f|5c|2e)/i.test(u.pathname))throw fault('invalid');
 const base={url:value,origin:u.origin};
 const parts=u.pathname.split('/').filter(Boolean).map(decodeURIComponent);
 const numeric=(s:string|undefined)=>!!s&&/^[1-9]\d{0,14}$/.test(s)&&Number.isSafeInteger(Number(s));
 if(u.hostname==='dev.azure.com'||/^[a-zA-Z0-9-]+\.visualstudio\.com$/.test(u.hostname)){
 const org=u.hostname==='dev.azure.com'?parts.shift():u.hostname.split('.')[0];
 const project=parts.shift();if(!org||!project||!/^[-a-zA-Z0-9_.]+$/.test(org)||/[/\\]/.test(project))throw fault('invalid');
 if(parts[0]==='_workitems'&&parts[1]==='edit'&&parts.length===3&&numeric(parts[2])&&!u.search)return {...base,family:'azure-devops',org,project,id:parts[2],kind:'workitem'};
 if(parts[0]==='_wiki'&&parts[1]==='wikis'&&parts[2]&&(!parts[3]||numeric(parts[3]))){
 for(const k of u.searchParams.keys())if(k!=='pagePath')throw fault('invalid');
 const pagePath=u.searchParams.get('pagePath')??undefined;
 if(pagePath&&(!pagePath.startsWith('/')||pagePath.includes('\0')||pagePath.length>2048))throw fault('invalid');
 if(!parts[3]&&!pagePath)throw fault('invalid');
 return {...base,family:'azure-devops',org,project,wiki:parts[2],id:parts[3],pagePath,kind:'wiki'};
 }
 throw fault('unsupported','Only Azure DevOps work-item and wiki URLs are supported; no PR or Git URLs.');
 }
 let id:string|undefined,tiny:string|undefined;
 const pageAt=parts.indexOf('pages');if(pageAt>=0&&numeric(parts[pageAt+1]))id=parts[pageAt+1];
 else if((u.pathname==='/pages/viewpage.action'||u.pathname==='/wiki/pages/viewpage.action')&&numeric(u.searchParams.get('pageId')??undefined))id=u.searchParams.get('pageId')!;
 else if(parts.length===2&&parts[0]==='x'&&/^[A-Za-z0-9_-]{1,32}$/.test(parts[1]))tiny=parts[1];
 if(!id&&!tiny)throw fault('unsupported','Use a Confluence page URL with a numeric page ID.');
 for(const k of u.searchParams.keys())if(k!=='pageId')throw fault('invalid');
 return {...base,family:'confluence',id,tiny,kind:'page'};
}
export interface ReadCall {name:string;arguments:Record<string,unknown>}
// A closed argument generator, not an API for a model/server/renderer to nominate calls.
export function schemaCall(tools:Tool[],name:string,args:Record<string,unknown>):ReadCall {
 const contracts:Record<string,Record<string,string>>={
  getAccessibleAtlassianResources:{},
  getConfluencePage:{cloudId:'string',pageId:'string',contentFormat:'string'},
  getConfluenceContent:{cloudId:'string',content_id:'string',content_url:'string',content_format:'string',detail:'string'},
  wit_work_item:{action:'string',project:'string',id:'number',ids:'array:number',artifactUris:'array:string',workItemId:'number',fields:'array:string',expand:'string',top:'number',continuationToken:'string',includeCompleted:'boolean',type:'string',skip:'number',team:'string',iterationId:'string',workItemType:'string'},
  wiki:{action:'string',url:'string',project:'string',wikiIdentifier:'string',pageId:'number',path:'string',top:'number',continuationToken:'string',pageViewsForDays:'number',recursionLevel:'string'},
 };
 const contract=contracts[name],matches=tools.filter(t=>t.name===name);
 if(!contract||matches.length!==1)throw fault('unsupported');
 const record=(v:any)=>v&&typeof v==='object'&&!Array.isArray(v);
 const s=matches[0].inputSchema as any,rootKeys=new Set(['type','properties','required','additionalProperties','title','description','$schema']);
 if(!record(s)||s.type!=='object'||!record(s.properties)||Object.keys(s).some(k=>!rootKeys.has(k))||s.additionalProperties!==undefined&&typeof s.additionalProperties!=='boolean')throw fault('unsupported');
 const required=s.required??[];
 if(!Array.isArray(required)||new Set(required).size!==required.length||required.some((k:unknown)=>typeof k!=='string'||!Object.hasOwn(args,k)||!Object.hasOwn(s.properties,k)))throw fault('unsupported');
 const propertyKeys=new Set(['type','title','description','enum','const','minimum','maximum','exclusiveMinimum','exclusiveMaximum','multipleOf','minLength','maxLength','pattern','format']);
 const validate=(p:any,type:string,present:boolean,value:any,defaultAllowed=false):void=>{
  const array=type.startsWith('array:'),expected=array?'array':type;
  if(!record(p)||Object.keys(p).some(key=>!propertyKeys.has(key)&&!(key==='default'&&defaultAllowed)&&!(array&&['items','minItems','maxItems','uniqueItems'].includes(key)))||p.type!==expected&&!(expected==='number'&&p.type==='integer'))throw fault('unsupported');
  for(const key of ['title','description'])if(p[key]!==undefined&&typeof p[key]!=='string')throw fault('unsupported');
  if(array){
   // Only the known official primitive-array fields; never server execution selectors.
   validate(p.items,type.slice(6),false,undefined);
   if(p.enum!==undefined||Object.hasOwn(p,'const')||Object.keys(p).some(k=>['minimum','maximum','exclusiveMinimum','exclusiveMaximum','multipleOf','minLength','maxLength','pattern','format'].includes(k)))throw fault('unsupported');
   for(const key of ['minItems','maxItems'])if(p[key]!==undefined&&(!Number.isSafeInteger(p[key])||p[key]<0))throw fault('unsupported');
   if(p.minItems!==undefined&&p.maxItems!==undefined&&p.minItems>p.maxItems||p.uniqueItems!==undefined&&typeof p.uniqueItems!=='boolean')throw fault('unsupported');
   if(present){if(!Array.isArray(value)||p.minItems!==undefined&&value.length<p.minItems||p.maxItems!==undefined&&value.length>p.maxItems||p.uniqueItems&&new Set(value).size!==value.length)throw fault('unsupported');for(const v of value)validate(p.items,type.slice(6),true,v);}
   return;
  }
  const validType=(v:any)=>p.type==='integer'?Number.isSafeInteger(v):typeof v===p.type&&(typeof v!=='number'||Number.isFinite(v));
  if(p.enum!==undefined&&(!Array.isArray(p.enum)||!p.enum.length||new Set(p.enum).size!==p.enum.length||p.enum.some((v:any)=>!validType(v))))throw fault('unsupported');
  if(Object.hasOwn(p,'const')&&!validType(p.const))throw fault('unsupported');
  for(const key of ['minimum','maximum','exclusiveMinimum','exclusiveMaximum','multipleOf'])if(p[key]!==undefined&&(expected!=='number'||typeof p[key]!=='number'||!Number.isFinite(p[key])||key==='multipleOf'&&p[key]<=0))throw fault('unsupported');
  for(const key of ['minLength','maxLength'])if(p[key]!==undefined&&(p.type!=='string'||!Number.isSafeInteger(p[key])||p[key]<0))throw fault('unsupported');
  if(p.minimum!==undefined&&p.maximum!==undefined&&p.minimum>p.maximum||p.minLength!==undefined&&p.maxLength!==undefined&&p.minLength>p.maxLength)throw fault('unsupported');
  // Do not execute arbitrary server regular expressions in main (ReDoS).
  if(p.pattern!==undefined&&(p.type!=='string'||!['^[0-9]+$','^[1-9][0-9]*$'].includes(p.pattern)))throw fault('unsupported');
  if(p.format!==undefined&&(p.type!=='string'||p.format!=='uri'))throw fault('unsupported');
  if(!present&&!defaultAllowed)return;const v=present?value:p.default;
  if(!validType(v)||p.enum&&!p.enum.includes(v)||Object.hasOwn(p,'const')&&p.const!==v)throw fault('unsupported');
  if(typeof v==='number'&&(p.minimum!==undefined&&v<p.minimum||p.maximum!==undefined&&v>p.maximum||p.exclusiveMinimum!==undefined&&v<=p.exclusiveMinimum||p.exclusiveMaximum!==undefined&&v>=p.exclusiveMaximum||p.multipleOf!==undefined&&!Number.isInteger(v/p.multipleOf)))throw fault('unsupported');
  if(typeof v==='string'){
   const length=Array.from(v).length;
   if(p.minLength!==undefined&&length<p.minLength||p.maxLength!==undefined&&length>p.maxLength||p.pattern&&!new RegExp(p.pattern).test(v))throw fault('unsupported');
   if(p.format==='uri')try{new URL(v);}catch{throw fault('unsupported');}
  }
 };
 for(const [k,p] of Object.entries(s.properties) as [string,any][]){
  // Microsoft 600e6a055f11aebf88d7e3f31472f1f1c0f378b6: optional
  // dateInputSchema input metadata. Recognize only this omitted property;
  // never admit date formats generically or supply a historical-read selector.
  if(name==='wit_work_item'&&k==='asOf'){
   if(required.includes(k)||Object.hasOwn(args,k)||!record(p)||p.type!=='string'||p.format!=='date-time'||Object.keys(p).some(key=>!['type','format','title','description'].includes(key))||['title','description'].some(key=>p[key]!==undefined&&typeof p[key]!=='string'))throw fault('unsupported');
   continue;
  }
  if(!Object.hasOwn(contract,k))throw fault('unsupported');
  const knownDefault=!required.includes(k)&&(name==='wiki'&&k==='top'&&p?.default===20||name==='wit_work_item'&&k==='includeCompleted'&&p?.default===false);
  validate(p,contract[k],Object.hasOwn(args,k),args[k],knownDefault);
 }
 if(Object.keys(args).some(k=>!Object.hasOwn(s.properties,k)))throw fault('unsupported');
 return {name,arguments:args};
}
export function pageCall(tools:Tool[],s:Source,cloudId?:string):ReadCall {
 if(s.family==='confluence'){
 if(!s.id)throw fault('unsupported','Confluence short links require an explicit numeric page URL.');
 if(!cloudId)throw fault('unsupported','Server must expose accessible site metadata before page retrieval.');
 if(tools.some(t=>t.name==='getConfluenceContent'))return schemaCall(tools,'getConfluenceContent',{cloudId,content_id:s.id,content_format:'markdown',detail:'full'});
 if(tools.some(t=>t.name==='getConfluencePage'))return schemaCall(tools,'getConfluencePage',{cloudId,pageId:s.id,contentFormat:'markdown'});
 throw fault('unsupported','Third-party Confluence server requires a separately validated site-bound adapter.');
 }
 if(s.kind==='workitem')return schemaCall(tools,'wit_work_item',{action:'get',project:s.project!,id:Number(s.id)});
 const wiki=tools.find(t=>t.name==='wiki');const actions=(wiki?.inputSchema as any)?.properties?.action?.enum;
 if(Array.isArray(actions)&&actions.includes('get_page_content'))return schemaCall(tools,'wiki',{action:'get_page_content',url:s.url});
 return schemaCall(tools,'wiki',{action:'get_page',project:s.project!,wikiIdentifier:s.wiki!,...(s.id?{pageId:Number(s.id)}:{path:s.pagePath!})});
}
