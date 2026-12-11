import type {GenerationInventory} from '../../shared/context-generation';
/** Stable file order, bounded output cardinality and conservative JSON-escaped input bytes.
 * Shared by consent planning and execution: a batch is never a new read capability. */
export function partitionFiles<T extends {path:string;bytes:number}>(files:T[]):T[][] {
 const result:T[][]=[];let batch:T[]=[],bytes=0;
 for(const file of files){const size=file.bytes*2+Buffer.byteLength(file.path)*2+512;if(batch.length&&(batch.length>=12||bytes+size>70000)){result.push(batch);batch=[];bytes=0;}batch.push(file);bytes+=size;}
 if(batch.length||!result.length)result.push(batch);return result;
}
export function generationCalls(inventory:GenerationInventory){
 const batchCount=partitionFiles(inventory.files).length;let count=batchCount,level=batchCount;
 while(level>1){level=Math.ceil(level/2);count+=level;}
 return {batchCount,callCount:count};
}
