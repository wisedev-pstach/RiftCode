import {scratch} from './scratch';
import {test} from 'node:test';import assert from 'node:assert/strict';
import {GenerationStore} from '../src/main/context-generation/store';
import * as fsSync from 'node:fs';import * as fs from 'node:fs/promises';import {join} from 'node:path';
const scope={repositoryToken:'r',comparisonToken:'c'};const claim={text:'Generated briefing',evidence:[],uncertainty:'Not verified'};
const legacyAccepted={scope,id:'saved',fingerprint:'a'.repeat(64),label:'Fixture',provider:'claude' as const,createdAt:123,included:false,selection:{scope,provider:'claude' as const,sourceIds:[],includeBackground:false},content:{purpose:claim,priorities:[],files:[]}};
import {renderBriefingMarkdown} from '../src/renderer/src/context-briefing-markdown';
test('generated Markdown renders headings but has no executable links, raw HTML or image requests',()=>{
 const html=renderBriefingMarkdown('# Generated title\n\n## Intent\n\n[bad](javascript:alert) ![pixel](https://invalid/pixel) <img src=x onerror=alert(1)>');
 assert.doesNotMatch(html,/Generated title/,'leading document title is dropped');assert.match(html,/<h2>Intent<\/h2>/);assert.doesNotMatch(html,/<a\b|<img\b/);assert.match(html,/&lt;img/);
});
test('Markdown storage rejects public/missing files and failed publication retains last good JSON and Markdown',async()=>{
 const base=await fs.mkdtemp(scratch('markdown-storage-'));try{const repo=join(base,'repo');await fs.mkdir(repo);const store=await GenerationStore.open(base,repo,['pinned'],()=>{});const markdown='# Last good';const saved={...legacyAccepted,markdown,markdownLocation:store.markdownPath(markdown)};await store.write(saved,()=>{});
 await fs.chmod(saved.markdownLocation,0o644);await assert.rejects(store.read(scope,()=>{}),/private/);await fs.chmod(saved.markdownLocation,0o600);
 const next='# Replacement';await assert.rejects(store.write({...saved,markdown:next,markdownLocation:store.markdownPath(next)},()=>{if(fsSync.existsSync(store.markdownPath(next)))throw Error('stale after Markdown write');}),/stale/);assert.equal((await store.read(scope,()=>{}))?.markdown,markdown);await assert.rejects(fs.stat(store.markdownPath(next)),/ENOENT/);
 await fs.unlink(saved.markdownLocation);await assert.rejects(store.read(scope,()=>{}),/missing|unavailable/i);
 }finally{await fs.rm(base,{recursive:true,force:true});}
});
