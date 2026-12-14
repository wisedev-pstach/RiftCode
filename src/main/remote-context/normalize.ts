import type {CallToolResult} from '@modelcontextprotocol/client';
import type {RemoteFetchedDocument} from './driver-api';
import type {Source} from './read-plan';
import {assertDepth,fault} from './driver-io';
export function rawData(raw:CallToolResult):any {
 if(raw.isError)throw fault('unavailable','The server rejected the read request.');
 assertDepth(raw);if(Buffer.byteLength(JSON.stringify(raw))>1024*1024)throw fault('unsupported','Remote output exceeds the limit.');
 if(raw.structuredContent)return raw.structuredContent;
 let text=raw.content.filter(c=>c.type==='text').map(c=>c.text).join('\n');
 // Microsoft's official content-safety envelope is data framing, never authority.
 const framed=/^<<([a-f0-9]{32})>> \[UNTRUSTED [^\n]*\] <<\1>>\n([\s\S]*)\n<<\/\1>>$/.exec(text);if(framed)text=framed[2];
 if(!text)throw fault('unsupported','Server returned no text body.');
 try{const data=JSON.parse(text);assertDepth(data);return data;}catch(e){if((e as any)?.code)throw e;return {content:text};}
}
function plain(v:string):string {
 return v.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi,'').replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi,'').replace(/<\/?(?:p|div|br|h[1-6]|li|tr)\b[^>]*>/gi,'\n').replace(/<[^>]*>/g,'').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/!\[[^\]]*\]\([^)]*\)/g,'[image omitted]').trim();
}
export function normalize(raw:CallToolResult,source:Source):RemoteFetchedDocument {
 let d=rawData(raw),coverageLost=false;
 const coverage=(v:any)=>{if(v&&(v.partial===true||v.truncated===true||v.lostFeatures!==undefined&&(Array.isArray(v.lostFeatures)?v.lostFeatures.length>0:!!v.lostFeatures)))coverageLost=true;};
 coverage(d);if(d?.data&&typeof d.data==='object'){d=d.data;coverage(d);}
 if(d?.page&&typeof d.page==='object'){d=d.page;coverage(d);}
 if(!d||typeof d!=='object'||Array.isArray(d))throw fault('unsupported');
 if(d.id!==undefined&&source.id&&String(d.id)!==source.id)throw fault('unsupported','Returned document identity does not match the requested source.');
 const candidate=d.url??d.sourceUrl??d.source_url;
 if(candidate){
  let u:URL;try{u=new URL(candidate);}catch{throw fault('unsupported');}
  if(source.family==='azure-devops'&&source.kind==='workitem'){
   // Azure's documented legacy org.visualstudio.com and dev.azure.com/org aliases.
   // Match organization AND requested work-item path, not the shared Azure origin alone.
   if(u.protocol!=='https:'||u.username||u.password||u.hash||/%(?:2f|5c|2e)/i.test(u.pathname))throw fault('unsupported');
   let parts:string[];try{parts=u.pathname.split('/').filter(Boolean).map(decodeURIComponent);}catch{throw fault('unsupported');}
   const org=u.hostname==='dev.azure.com'?parts.shift():/^[a-z0-9-]+\.visualstudio\.com$/.test(u.hostname)?u.hostname.split('.')[0]:undefined;
   if(!org||org.toLowerCase()!==source.org?.toLowerCase())throw fault('unsupported','Returned organization does not match.');
   if(parts[0]?.toLowerCase()!=='_apis'){
    if(parts.shift()?.toLowerCase()!==source.project?.toLowerCase())throw fault('unsupported');
   }
   const rest=parts.join('/').toLowerCase();
   if(rest!==`_apis/wit/workitems/${source.id}`&&rest!==`_workitems/edit/${source.id}`)throw fault('unsupported','Returned work-item URL does not match.');
  }else if(u.origin!==source.origin)throw fault('unsupported','Returned source origin does not match.');
 }
 const fields=d.fields;
 const heading=typeof d.content==='string'?/^#{1,6} +([^\n]+)/m.exec(d.content)?.[1]:undefined;
 const title=d.title??fields?.['System.Title']??d.path?.split('/').pop()??heading??`Untitled ${source.kind} (${source.id??source.pagePath??'unknown'})`;
 let body=d.body?.storage?.value??d.body?.view?.value??d.body?.markdown?.value??d.body?.value??(typeof d.body==='string'?d.body:undefined)??d.content?.value??(typeof d.content==='string'?d.content:undefined)??d.markdown??d.text;
 if(fields){
  const relevant=new Set(['System.Description','Microsoft.VSTS.Common.AcceptanceCriteria','Microsoft.VSTS.TCM.ReproSteps','System.History','System.State','System.WorkItemType','Microsoft.VSTS.Common.Risk','Microsoft.VSTS.Common.BusinessValue','Microsoft.VSTS.Common.ValueArea','Microsoft.VSTS.Common.Priority','Microsoft.VSTS.Common.Severity']);
  const entries=Object.entries(fields);
  body=entries.filter(([k,v])=>relevant.has(k)&&(typeof v==='string'||typeof v==='number'||typeof v==='boolean')).map(([k,v])=>`${k}: ${v}`).join('\n\n');
  if(entries.some(([k,v])=>k!=='System.Title'&&!relevant.has(k)&&v!==null&&v!==undefined&&v!==''))coverageLost=true;
 }
 if(typeof body!=='string'||!body.trim()||typeof title!=='string')throw fault('unsupported','Server returned metadata but no supported document body.');
 if(coverageLost)body='[Incomplete remote content: the server reported conversion loss or additional fields were omitted.]\n\n'+body;
 const clean=plain(body),encoded=Buffer.from(clean);const partial=coverageLost||encoded.length>256*1024;
 const version=d.version?.number??d.version??d.rev??d.eTag??null;
 return {family:source.family,url:source.url,title:plain(title).slice(0,512),body:new TextDecoder().decode(encoded.subarray(0,256*1024),{stream:true}),version:typeof version==='number'||typeof version==='string'?String(version).slice(0,256):null,partial};
}
