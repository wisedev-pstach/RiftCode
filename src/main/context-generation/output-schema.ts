import {contextRoles} from '../../shared/context-generation';
import type {GenerationBundle} from './service';
/** Main-owned exact file contract. Provider output remains untrusted and is validated again locally. */
export function fileOutputSchema(bundle:GenerationBundle):Record<string,unknown>{
 const file=bundle.files[0];
 const citations:Record<string,unknown>[]=[{type:'object',properties:{path:{type:'string',enum:[file.path]},line:{type:'integer',minimum:1,maximum:file.body.split('\n').length}},required:['path','line'],additionalProperties:false}];
 const sources=[...bundle.sources.map(s=>s.id),...(bundle.background.trim()?['manual-background']:[])];
 if(sources.length)citations.push({type:'object',properties:{sourceId:{type:'string',enum:sources}},required:['sourceId'],additionalProperties:false});
 const claim={type:'object',properties:{text:{type:'string',minLength:1,maxLength:600},evidence:{type:'array',maxItems:2,items:citations.length===1?citations[0]:{anyOf:citations}},uncertainty:{anyOf:[{type:'string',minLength:1,maxLength:300},{type:'null'}]}},required:['text','evidence','uncertainty'],additionalProperties:false};
 return {type:'object',properties:{purpose:claim,priorities:{type:'array',maxItems:12,items:claim},files:{type:'array',minItems:1,maxItems:1,items:{type:'object',properties:{path:{type:'string',enum:[file.path]},role:{type:'string',enum:[...contextRoles]},what:claim,purpose:claim,placement:claim,watchFor:claim,flows:{type:'array',maxItems:8,items:claim}},required:['path','role','what','purpose','placement','watchFor','flows'],additionalProperties:false}}},required:['purpose','priorities','files'],additionalProperties:false};
}
