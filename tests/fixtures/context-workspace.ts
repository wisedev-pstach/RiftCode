import type {Page} from '@playwright/test';
import {reviewChatShim} from './review-chat-shim';
/** Synthetic boundary only; production App and xterm components are unchanged. */
export async function contextFixture(page:Page){await reviewChatShim(page);await page.addInitScript(()=>{
const w=window as any;localStorage.setItem('rift:theme','dark');
w.contextCalls=[];const scope={repositoryToken:'notes-repo',comparisonToken:'working'};
const ok=(input:any,value:any)=>({ok:true,requestId:input.requestId,scope,snapshotId:'synthetic-1',issues:[],value});
const doc={id:'guide',label:'Review guide',line:1};
const files=['src/notes.ts','src/store.ts'];
const signals=(path:string)=>({path,score:0,level:'low',reasons:[],changeLines:2,references:null,tests:null,dataAccess:null,limitations:['Text references are not semantic calls.']});
w.contextRepository={root:'/synthetic/notes-service',name:'notes-service',branch:'feature/notes',baseBranch:'main',targetBranch:null,targetBranches:[],comparisonId:'working-tree',comparisonLabel:'Working tree',startRevision:'HEAD',endRevision:null,includeUntracked:true,comparisons:[{id:'working-tree',kind:'working-tree',label:'Working tree',detail:'Synthetic'}],files:files.map(path=>({path,status:'modified',additions:1,deletions:1})),additions:2,deletions:2,updatedAt:0};
w.rift={platform:'linux',setTheme:async()=>{},copyText:async(text:string)=>{w.copiedContext=text;},checkForUpdate:async()=>({currentVersion:'0.8.3',latestVersion:null,releaseNotes:[],updateAvailable:false,installSupported:false,error:null}),openRepository:async()=>w.contextRepository,refreshRepository:async()=>w.contextRepository,listRepositoryFiles:async()=>files,getFilePatch:async(path:string)=>({path,binary:false,patch:'@@ -1 +1 @@\n-export const oldNote = 0;\n+export const note = 1;\n'}),readRepositoryViewFile:async(path:string)=>({path,content:'export const note = 1;\n',binary:false,truncated:false}),listAgents:async()=>[],onRepositoryChanged:(cb:any)=>{w.contextChanged=cb;return()=>{};},onAgentEvent:()=>()=>{},chooseContextResources:async()=>[{path:'/synthetic/reference.pdf',kind:'file',label:'Reference.pdf'}],saveClipboardImage:async()=>'/synthetic/clipboard.png',context:{
 discover:async(i:any)=>ok(i,{features:[],selectedFeatureId:null,selectionReason:'none',sources:[]}),
 briefing:async(i:any)=>ok(i,{feature:null,summary:null,groups:[{key:'source',kind:'layer',title:'Source changes',goal:'Review the changed files',story:null,steps:files.map(path=>({path,name:path.split('/').pop(),layer:'Source',chainStep:null,tasks:[],alsoIn:[],test:false}))}],chains:[],decisions:[],totals:{changed:2,mapped:0,unmapped:2,tests:0},signals:{coverage:'partial',files:files.map(signals)},documents:[doc]}),
 file:async(i:any)=>{w.contextCalls.push(i);if(w.delayFile)await new Promise(r=>{w.resolveFile=r;});return ok(i,{path:i.path,layer:'Source',declarations:[],typeNames:[],feature:null,tasks:[],stories:[],requirements:[],components:[],chains:[],decisions:[],short:{what:['Source facts for '+i.path],purpose:['No linked purpose available.'],place:['Source layer'],watch:['Inspect changed behavior.'],sources:[doc]},relations:{status:'unsupported',method:'none',indexedAt:null,incoming:[],incoming2:[],outgoing:[],limitations:['No reference index available.']},signals:signals(i.path)});},
 document:async(i:any)=>ok(i,{id:'guide',label:'Review guide',content:'# Review\n<script>window.contextInjected=true</script>\n![remote](https://example.invalid/image.png)',format:'markdown',truncated:false,focusLine:1}),
 chooseReference:async(i:any)=>ok(i,{referenceId:'picked',label:'Reference.pdf',resource:{path:'/synthetic/reference.pdf',kind:i.kind,label:'Reference.pdf'}}),forgetReference:async(i:any)=>ok(i,null),refresh:async(i:any)=>ok(i,{features:[],selectedFeatureId:null,selectionReason:'none',sources:[]}),cancel:async()=>{}
}};
});await page.goto('/');}

/** Real production TerminalService + node-pty; harmless raw stdin recorder, no provider. */
export async function nativeContextTerminals(page:Page){
 const {mkdtemp,writeFile,rm}=await import('node:fs/promises');const {join}=await import('node:path');
 const {TerminalService}=await import('../../src/main/terminal-service');
 const root=await mkdtemp(join((await import('node:os')).tmpdir(),'rift-context-pty-'));const command=join(root,'harmless-context-fixture');
 await writeFile(command,'#!/usr/bin/env node\nprocess.stdin.setRawMode(true);process.stdout.write("CONTEXT_PTY_READY PID="+process.pid+"\\r\\n\\x1b[?2004h");process.stdin.on("data",data=>process.stdout.write("INPUT="+data.toString("hex")+"\\r\\n"));\n',{mode:0o700});
 const services={terminal:new TerminalService(async()=>command),review:new TerminalService(async()=>command)};
 const calls:{kind:string;slot:string;id?:string}[]=[];
 const service=(slot:'terminal'|'review'='terminal')=>services[slot];
 await page.exposeFunction('contextNativeStart',async(provider:any,mode:any,cols:number,rows:number,_resume:any,slot:'terminal'|'review'='terminal')=>{const state=await service(slot).start(root,provider,mode,cols,rows);calls.push({kind:'start',slot,id:state.id});return state;});
 await page.exposeFunction('contextNativeRead',(id:string|null,cursor:number,slot:'terminal'|'review'='terminal')=>service(slot).read(id,cursor));
 await page.exposeFunction('contextNativeResize',(id:string,cols:number,rows:number,slot:'terminal'|'review'='terminal')=>service(slot).resize(id,cols,rows));
 await page.exposeFunction('contextNativeInput',(id:string,data:string,paste:boolean,slot:'terminal'|'review'='terminal')=>{calls.push({kind:'input',slot,id});service(slot).input(id,data,paste);});
 await page.exposeFunction('contextNativeStop',(slot:'terminal'|'review'='terminal')=>{calls.push({kind:'stop',slot});service(slot).reset();});
 await page.addInitScript(()=>{const w=window as any;Object.assign(w.rift,{terminalStart:w.contextNativeStart,terminalRead:w.contextNativeRead,terminalResize:w.contextNativeResize,terminalInput:w.contextNativeInput,terminalStop:w.contextNativeStop,terminalSessions:async()=>[]});});
 await page.reload();
 return {calls,services,root,cleanup:async()=>{services.terminal.reset();services.review.reset();await rm(root,{recursive:true,force:true});}};
}

/** Real bounded Context service, synthetic scratch files; browser RPC bypasses Electron IPC. */
export async function nativeContextBackend(page:Page,withSpecs=false){
 const {mkdtemp,mkdir,writeFile,rm}=await import('node:fs/promises');const {join}=await import('node:path');
 const {createContextService}=await import('../../src/main/context/service');
 const base=await mkdtemp(join((await import('node:os')).tmpdir(),'rift-context-native-ui-'));const root=join(base,'notes-service');await mkdir(join(root,'src'),{recursive:true});
 await writeFile(join(root,'src/notes.ts'),'/** Store a note locally. */\nexport function saveNote(text: string) { return text.trim(); }\n');
 await writeFile(join(root,'src/store.ts'),'export const store = new Map();\n');
 if(withSpecs){await mkdir(join(root,'specs','001-notes'),{recursive:true});await writeFile(join(root,'specs','001-notes','spec.md'),'# Local notes\n\n### User Story 1 – Save notes (Priority: P1)\n\nStore private notes locally.\n\n- **FR-001**: Preserve note text.\n');await writeFile(join(root,'specs','001-notes','tasks.md'),'## Phase 1: Notes\n\n- [ ] T001 [US1] Implement `src/notes.ts`\n');}
 const pdf=join(base,'reference.pdf');await writeFile(pdf,'%PDF-1.7 unsupported synthetic reference');
 const snapshot=await page.evaluate(()=>(window as any).contextRepository);snapshot.root=root;
 const service=await createContextService({userData:join(base,'user-data'),getRepository:()=>({snapshot,epoch:'ui-fixture-1'}),chooseReference:async()=>pdf});
 const calls:string[]=[];
 for(const name of ['discover','briefing','file','document','chooseReference','forgetReference','refresh','cancel'] as const){await page.exposeFunction('nativeContext_'+name,(input:any)=>{calls.push(name);return (service[name] as any)(input);});}
 await page.addInitScript(({root})=>{const w=window as any;w.contextRepository.root=root;for(const name of ['discover','briefing','file','document','chooseReference','forgetReference','refresh','cancel'])w.rift.context[name]=w['nativeContext_'+name];},{root});await page.reload();
 return {calls,service,root,cleanup:async()=>{await service.dispose();await rm(base,{recursive:true,force:true});}};
}
