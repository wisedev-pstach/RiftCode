import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseSavedGenerationContext,manualGenerationSources} from '../src/main/context-generation/manual-evidence';
test('saved links are explicit reference metadata, never fetched; unsupported resources require grants',()=>{
 const value=parseSavedGenerationContext(JSON.stringify({version:4,workspaceContext:{details:'Synthetic goal',links:['https://example.invalid/spec'],resources:[{path:'/synthetic/ungranted.pdf',kind:'file'}]}}));
 const sources=manualGenerationSources(value);assert.equal(sources.length,1);assert.match(sources[0].body,/https:\/\/example.invalid\/spec/);assert.match(sources[0].body,/not fetched/);assert.equal(value.details,'Synthetic goal');
 for(const links of [['file:///etc/passwd'],['https://user:password@example.invalid/'],['not a URL']])assert.throws(()=>parseSavedGenerationContext(JSON.stringify({version:4,workspaceContext:{details:'',links,resources:[]}})),/link/i);
 assert.throws(()=>parseSavedGenerationContext(JSON.stringify({version:4,workspaceContext:{details:'',links:[],resources:[],unexpected:'x'}})),/saved/i);
});
