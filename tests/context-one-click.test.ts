import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateSemanticContext} from '../src/main/context-generation/service';
const scope={repositoryToken:'r',comparisonToken:'c'};
const bundle={scope,label:'branch',fingerprint:'x',files:[{path:'src/a.ts',body:'export const x = 1;',startLine:1}],sources:[],background:''};
const claim={text:'Defines x.',evidence:[{path:'src/a.ts',line:1}],uncertainty:null};
const output=()=>({purpose:claim,priorities:[],files:[{path:'src/a.ts',role:'Model',what:claim,purpose:claim,placement:claim,watchFor:claim,flows:[claim]}]});
test('agent-authored flow steps retain real citations and reject invented or excessive steps',()=>{
 assert.deepEqual(validateSemanticContext(JSON.stringify(output()),bundle).files[0].flows,[claim]);
 const invalid=output();invalid.files[0].flows=[{...claim,evidence:[{path:'src/a.ts',line:2}]}];
 assert.throws(()=>validateSemanticContext(JSON.stringify(invalid),bundle),/citation/);
 const excessive=output();excessive.files[0].flows=Array(9).fill(claim);assert.throws(()=>validateSemanticContext(JSON.stringify(excessive),bundle),/flow/i);
});
