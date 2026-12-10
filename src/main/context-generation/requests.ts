import {validGenerationModel,type ContextGenerationApi} from '../../shared/context-generation';
const fields:Record<keyof ContextGenerationApi,string[]>={load:['scope'],prepare:['scope','provider','sourceIds','includeBackground'],generate:['scope','planId','requestId','consent'],accept:['scope','previewId'],setIncluded:['scope','included'],cancel:['requestId'],progress:['scope','requestId']};
function object(value:unknown,keys:string[]):asserts value is Record<string,any>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==keys.length||keys.some(k=>!Object.hasOwn(value,k)))throw Error('Invalid context generation request');}
const id=(v:unknown)=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(v);
/** Call before acquiring a service or touching filesystem/provider state. Sender authorization is separate. */
export function validateGenerationRequest<M extends keyof ContextGenerationApi>(method:M,input:unknown):asserts input is Parameters<NonNullable<ContextGenerationApi[M]>>[0]{
 const allowed=fields[method];if(!allowed)throw Error('Unknown generation operation');object(input,method==='prepare'?allowed.concat(...(input&&typeof input==='object'&&Object.hasOwn(input,'model')?[['model']]:[]),...(input&&typeof input==='object'&&Object.hasOwn(input,'allSources')?[['allSources']]:[])):allowed);
 if('scope' in input){object(input.scope,['repositoryToken','comparisonToken']);if(!id(input.scope.repositoryToken)||!id(input.scope.comparisonToken))throw Error('Invalid generation scope');}
 for(const field of ['requestId','planId','previewId'])if(field in input&&!id(input[field]))throw Error('Invalid generation identifier');
 if(method==='prepare'&&(!['claude','codex','opencode'].includes(input.provider)||typeof input.includeBackground!=='boolean'||!Array.isArray(input.sourceIds)||input.sourceIds.length>24||new Set(input.sourceIds).size!==input.sourceIds.length||input.sourceIds.some((v:unknown)=>!id(v))))throw Error('Invalid generation selection');
 if(method==='prepare'&&('model' in input&&!validGenerationModel(input.model)||'allSources' in input&&input.allSources!==true))throw Error('Invalid analysis model or all-source selection');
 if(method==='generate'&&input.consent!==true)throw Error('Explicit generation consent required');
 if(method==='setIncluded'&&typeof input.included!=='boolean')throw Error('Invalid future-prompt inclusion');
}
