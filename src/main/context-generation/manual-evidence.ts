import type {ContextManualData} from '../../shared/context-workspace';
/** Parse only the bounded v4 authoring projection. URLs/paths confer no network/read authority. */
export function parseSavedGenerationContext(raw:unknown):ContextManualData {
 if(raw===null||raw==='')return {details:'',links:[],resources:[]};
 if(typeof raw!=='string'||raw.length>4000000)throw Error('Saved Context exceeds limit');
 const value=JSON.parse(raw);if(!value||value.version!==4)throw Error('Unsupported saved Context');
 const v=value.workspaceContext??{details:'',links:[],resources:[]};
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!['details','links','resources'].includes(k))||typeof v.details!=='string'||v.details.length>40000||!Array.isArray(v.links)||v.links.length>24||!Array.isArray(v.resources)||v.resources.length>24)throw Error('Invalid saved Context; edit or remove unsupported evidence in Sources');
 for(const link of v.links){if(typeof link!=='string'||link.length>4096)throw Error('Invalid saved link');let url:URL;try{url=new URL(link)}catch{throw Error('Invalid saved link')};if(!['https:','http:'].includes(url.protocol)||url.username||url.password||/[\x00-\x20]/.test(link))throw Error('Unsafe saved link; remove credentials or unsupported scheme before analysis');}
 for(const r of v.resources)if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).some(k=>!['path','kind','label'].includes(k))||typeof r.path!=='string'||!r.path||r.path.length>4096||/[\x00-\x1f]/.test(r.path)||!['file','directory'].includes(r.kind)||r.label!==undefined&&(typeof r.label!=='string'||r.label.length>1024))throw Error('Invalid saved local resource; re-pick it in Sources');
 return structuredClone(v);
}
export function manualGenerationSources(value:ContextManualData){return value.links.map((url,index)=>({id:`manual-link:${index}`,label:`Reference only · ${url}`,body:`Linked document supplied by the user. Rift has not fetched it, so its content is not included here. If a Confluence, Jira or Azure DevOps read tool is available to you, read this page or work item with it and use what it says; otherwise do not infer its contents. Supplied URL: ${url}`}));}
