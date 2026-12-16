import {realpath} from 'node:fs/promises';
import {MAX_FACTORY_CONTEXT_MARKDOWN_BYTES,type FactoryContextSource} from '../../shared/factory-api';
import {GrantStore} from '../context/grants';
import {documentExtension, readText, walk} from '../context/io';
import {manualGenerationSources} from '../context-generation/manual-evidence';
import {readArtifact} from './artifacts';
import type {FactoryStore} from './store';

type Folder = Extract<FactoryContextSource,{kind:'folder'}>;
const MAX_SOURCE_BYTES = 64 * 1024;
const MAX_DOCUMENT_BYTES = 24 * 1024;
const MAX_DOCUMENTS_PER_FOLDER = 20;

export async function registerPlanningFolder(store:GrantStore,selected:string,check:()=>void):Promise<Folder> {
  const path=await realpath(selected);
  check();
  const previous=store.list().find(grant=>grant.path===path&&grant.kind==='directory');
  if(previous){
    if((await store.roots(check,new Set([previous.id]))).length)return {kind:'folder',id:previous.id,label:previous.label};
    await store.remove(previous.id,check);
  }
  const {id,label}=await store.add(path,'directory',check);
  return {kind:'folder',id,label};
}

export async function readPlanningContext(sources:readonly FactoryContextSource[],store:GrantStore|null,artifactStore:FactoryStore,check:()=>void){
  const folders=sources.filter(source=>source.kind==='folder');
  const roots=await store?.roots(check,new Set(folders.map(folder=>folder.id)))??[];
  const links=manualGenerationSources({details:'',resources:[],links:sources.filter(source=>source.kind==='link').map(source=>source.url)});
  const budget={candidates:0,bytes:0};
  let remainingBytes=MAX_SOURCE_BYTES;
  const markdown:{file:string;text:string}[]=[];
  for(const source of sources){
    if(source.kind!=='markdown')continue;
    check();
    const {record,content}=await readArtifact(artifactStore,source.id,MAX_FACTORY_CONTEXT_MARKDOWN_BYTES);
    if(record.kind!=='markdown')throw new Error('The saved context is not a Markdown document.');
    const entry={file:source.label,text:content.toString('utf8')};
    remainingBytes-=Buffer.byteLength(JSON.stringify(entry));
    if(remainingBytes<=0)throw new Error('Saved Markdown exceeds the planning context limit.');
    markdown.push(entry);
  }
  const documents=[];
  for(const folder of folders){
    check();
    const root=roots.find(candidate=>candidate.id===folder.id);
    if(!root)throw new Error(`The folder “${folder.label}” is unavailable. Remove it and use Add folder to select it again.`);
    const scan=await walk(root.root,check,budget);
    const files=scan.files.filter(file=>documentExtension(file)&&!file.split('/').some(part=>part.startsWith('.'))).sort();
    const entries:{file:string;text:string}[]=[];
    let partial=scan.limited||!!scan.issues.length||files.length>MAX_DOCUMENTS_PER_FOLDER;
    for(const file of files.slice(0,MAX_DOCUMENTS_PER_FOLDER)){
      check();
      if(!remainingBytes){partial=true;break;}
      try{
        const {text}=await readText(root.root,file,Math.min(MAX_DOCUMENT_BYTES,remainingBytes),check,root.identity);
        if(!text.trim())continue;
        const entry={file,text};
        const bytes=Buffer.byteLength(JSON.stringify(entry));
        if(bytes>remainingBytes){partial=true;continue;}
        remainingBytes-=bytes;
        entries.push(entry);
      }catch{check();partial=true;}
    }
    if(!entries.length)throw new Error(`No Markdown or text could be included from “${root.label}”. Choose a folder with readable .md or .txt files, or remove it from the brief.`);
    documents.push({folder:root.label,partial,entries});
  }
  return {links,documents,...(markdown.length?{markdown}:{})};
}

export function approvedRequirements(brief:string,sources?:Awaited<ReturnType<typeof readPlanningContext>>):string[]{
  const requirements=[brief.trim()].filter(Boolean);
  if(!sources)return requirements;
  for(const {file,text} of sources.markdown??[])requirements.push(`## ${file}\n\n${text}`);
  for(const {folder,entries,partial} of sources.documents){
    const heading=partial?`## ${folder} (partially read)`:`## ${folder}`;
    requirements.push([heading,...entries.map(({file,text})=>`### ${file}\n\n${text}`)].join('\n\n'));
  }
  for(const link of sources.links)requirements.push(link.body);
  return requirements;
}
