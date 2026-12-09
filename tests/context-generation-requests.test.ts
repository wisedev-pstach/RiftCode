import {test} from 'node:test';
import assert from 'node:assert/strict';

test('closed generation request validator rejects extra fields, executable overrides, arbitrary scope/path bodies and broad consent',async()=>{
 const {validateGenerationRequest}=await import('../src/main/context-generation/requests');
 const scope={repositoryToken:'repo-1',comparisonToken:'comparison-1'};
 const good={scope,provider:'claude',sourceIds:['cached-policy'],includeBackground:false};
 assert.doesNotThrow(()=>validateGenerationRequest('prepare',good));
 for(const input of [{...good,executable:'/bin/sh'},{...good,body:'private'},{...good,path:'../secret'},{...good,provider:'other'},{...good,sourceIds:['x','x']},{...good,scope:{...scope,root:'/arbitrary'}}])assert.throws(()=>validateGenerationRequest('prepare',input));
 assert.throws(()=>validateGenerationRequest('generate',{scope,planId:'plan',requestId:'request',consent:false}));
 assert.doesNotThrow(()=>validateGenerationRequest('generate',{scope,planId:'plan',requestId:'request',consent:true}));
 assert.throws(()=>validateGenerationRequest('cancel',{requestId:'request',scope}));
});
