import {StringDecoder} from 'node:string_decoder';
import type {VerificationReceipt} from '../../shared/factory-verification';
import {verificationFailure} from './diagnostics';
import {buildFactoryPrompt,FactoryPromptSizeError,MAX_FACTORY_PROMPT_BYTES,type FactoryPromptContext,type FactorySkill} from './skills';

const MAX_EXCERPT_BYTES_PER_CHECK=4*1024;
const MAX_REPAIR_OUTPUT_BYTES=24*1024;
const omission='\n… output shortened …\n';
const encodedContentBytes=(value:string)=>Buffer.byteLength(JSON.stringify(value))-2;

function logExcerpt(output:string,budget:number):string{
 const text=output.trim();
 if(!text||budget<=0)return '';
 const bytes=Buffer.from(text);
 if(bytes.length<=budget&&encodedContentBytes(text)<=budget)return text;
 for(let keep=Math.min(budget,bytes.length-1);keep>1;keep=Math.floor(keep/2)){
  const head=new StringDecoder('utf8').write(bytes.subarray(0,Math.ceil(keep/2)));
  let tailStart=bytes.length-Math.floor(keep/2);
  while(tailStart<bytes.length&&(bytes[tailStart]&0xc0)===0x80)tailStart++;
  const sample=head.trimEnd()+omission+bytes.subarray(tailStart).toString('utf8').trimStart();
  if(encodedContentBytes(sample)<=budget)return sample;
 }
 return '';
}

/**
 * Keep the approved context and every check outcome intact. Budget only the
 * raw output excerpts, using their byte size in the final JSON prompt.
 */
export function buildFactoryTaskPrompt(skill:FactorySkill,context:Omit<FactoryPromptContext,'testReceipts'>,receipts:readonly VerificationReceipt[]):string{
 const results=receipts.map(receipt=>{
  const {process,stale,checksPassed}=receipt;
  return {
   commandId:process.commandId,reason:process.reason,exitCode:process.exitCode,signal:process.signal,
   stale,checksPassed,stdoutBytes:process.stdoutBytes,stderrBytes:process.stderrBytes,
   ...(!checksPassed||stale?{diagnostic:verificationFailure(receipt),stdoutExcerpt:'',stderrExcerpt:''}:{})
  };
 });
 let base:string;
 try{base=buildFactoryPrompt(skill,{...context,testReceipts:results});}
 catch(error){
  if(error instanceof FactoryPromptSizeError)throw new Error('The approved brief and task exceed the 256 KiB context limit. Shorten the brief or split the task, then approve it again.',{cause:error});
  throw error;
 }
 const failures=results.filter(result=>!result.checksPassed||result.stale).length;
 if(!failures)return base;
 const available=Math.min(MAX_REPAIR_OUTPUT_BYTES,MAX_FACTORY_PROMPT_BYTES-Buffer.byteLength(base));
 const perCheck=Math.min(MAX_EXCERPT_BYTES_PER_CHECK,Math.floor(available/failures));
 if(!perCheck)return base;
 for(const [index,result] of results.entries()){
  if(result.checksPassed&&!result.stale)continue;
  const {stdout,stderr}=receipts[index].process;
  result.stderrExcerpt=logExcerpt(stderr,stdout.trim()?Math.floor(perCheck/2):perCheck);
  result.stdoutExcerpt=logExcerpt(stdout,perCheck-encodedContentBytes(result.stderrExcerpt));
 }
 return buildFactoryPrompt(skill,{...context,testReceipts:results});
}
