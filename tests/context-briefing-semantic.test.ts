import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildBriefing} from '../src/main/context/briefing';

test('unselected arbitrary docs and generated manifests never become a semantic briefing; actual changes stay counted without Part groups',async()=>{
 const files=Array.from({length:45},(_,i)=>({path:`obj/generated-${i}.json`,status:'modified',additions:1,deletions:0}));
 const data={sourceFiles:new Map(),docs:[{id:'manifest',rel:'obj/files.md',text:'/private/build/cache/file.dll\n'.repeat(200)}]} as any;
 const result=await buildBriefing(data,null,{files} as any,()=>{});
 assert.equal(result.summary,null,'unselected documents must not impersonate agent understanding');
 assert.equal(result.totals.changed,45);
 assert.equal(result.groups.flatMap(g=>g.steps).length,45);
 assert.equal(result.groups.length,1,'collapse once by role, never Other Part N');
});

test('analysis read exclusions never hide generated or binary files from actual comparison accounting',async()=>{
 const files=['src/notes.ts','dist/generated.json','assets/diagram.png'].map(path=>({path,status:'modified',additions:0,deletions:0}));const result=await buildBriefing({sourceFiles:new Map(),docs:[]} as any,null,{files} as any,()=>{});assert.equal(result.totals.changed,3);assert.deepEqual(result.groups.flatMap(g=>g.steps.map(s=>s.path)).sort(),files.map(f=>f.path).sort());
});

test('selected generated documents and path manifests are not semantic summaries',async()=>{
 const docs=[{id:'manifest',rel:'obj/spec.md',text:'C:/build/artifact.dll\n'.repeat(40)}];
 const data={sourceFiles:new Map(),docs} as any;
 const selected={id:'selected',title:'Feature',branch:null,docs} as any;
 const result=await buildBriefing(data,selected,{files:[]} as any,()=>{});
 assert.equal(result.summary,null);
});
