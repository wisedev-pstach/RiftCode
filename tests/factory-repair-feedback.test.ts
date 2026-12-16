import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {VerificationReceipt} from '../src/shared/factory-verification';
import {buildFactoryTaskPrompt} from '../src/main/factory/repair-feedback';
import {MAX_FACTORY_PROMPT_BYTES,type FactorySkill} from '../src/main/factory/skills';

const skill:FactorySkill={id:'factory-test-repair',description:'Fixture',body:'Repair within the approved scope.'};
const context={acceptedRequirements:'Keep all existing behavior.',plan:'Approved plan',taskSpec:{id:'T1'},dependencySummaries:[]};
const source={taskRevision:'attempt-1',fingerprint:'fixture'};
function failedReceipt(stdout:string,stderr:string):VerificationReceipt{
 return {
  receiptId:'receipt-1',taskId:'T1',taskRevision:source.taskRevision,before:source,after:source,
  checksPassed:false,stale:false,evidenceType:'raw-exit',
  process:{
   invocationId:'process-1',startedAt:'',completedAt:'',executable:'/repo/check',args:[],cwd:'/repo',
   commandId:'format',policyId:'fixture',approvalRevision:1,reason:'nonzero',exitCode:2,signal:null,
   stdout,stderr,stdoutBytes:Buffer.byteLength(stdout),stderrBytes:Buffer.byteLength(stderr),cleanup:'posix-group-exited'
  }
 };
}
const payload=(prompt:string)=>JSON.parse(prompt.slice(prompt.indexOf('\n{"acceptedRequirements"')+1));

test('repair excerpts respect the serialized prompt budget even with Unicode and escaped output',()=>{
 const receipt=failedReceipt('"\\\u0001𐐷\n'.repeat(10000),'src/a.cs(1,1): error ENDOFLINE\n'.repeat(10000));
 const summaryOnly={...receipt,process:{...receipt.process,stdout:'',stderr:''}};
 const baseline=buildFactoryTaskPrompt(skill,context,[summaryOnly]);
 const nearlyFull={...context,plan:context.plan+'o'.repeat(MAX_FACTORY_PROMPT_BYTES-Buffer.byteLength(baseline)-280)};
 const prompt=buildFactoryTaskPrompt(skill,nearlyFull,[receipt]);
 assert.ok(Buffer.byteLength(prompt)<=MAX_FACTORY_PROMPT_BYTES);
 const reflected=payload(prompt);
 assert.equal(reflected.plan,nearlyFull.plan);
 assert.equal(reflected.acceptedRequirements,context.acceptedRequirements);
 const [feedback]=reflected.testReceipts;
 assert.equal(feedback.commandId,'format');
 assert.equal(feedback.exitCode,2);
 assert.match(feedback.diagnostic,/ENDOFLINE/);
 assert.match(feedback.stderrExcerpt,/error ENDOFLINE/);
 assert.match(feedback.stderrExcerpt,/output shortened/);
 assert.equal(receipt.process.stderr.length,310000);
});

test('reports oversized approved task context separately from verification output',()=>{
 assert.throws(()=>buildFactoryTaskPrompt(skill,{...context,plan:'x'.repeat(MAX_FACTORY_PROMPT_BYTES)},[]),/approved brief and task.*Shorten/);
});
