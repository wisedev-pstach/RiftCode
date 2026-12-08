import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// Execute actual production methods and relevant field initializers, never copied handlers.
const source=readFileSync(new URL('../src/renderer/src/app.component.ts',import.meta.url),'utf8');
const ast=ts.createSourceFile('app.ts',source,ts.ScriptTarget.Latest,true);
const app=ast.statements.find(n=>ts.isClassDeclaration(n)&&n.name?.text==='AppComponent') as ts.ClassDeclaration;
const names=new Set(['resetContextDraft','ensureContextDraft','appendContextResource','appendContextResources','contextDraftCurrent','createContextApi','addContextResources','pasteContextResources','pasteContextImage','saveWorkspaceContext','openContextDialog','closeContextDialog','closeContextWorkspace','clearReviewSession']);
const members=app.members.filter(n=>n.name&&(names.has(n.name.getText(ast))||(ts.isPropertyDeclaration(n)&&['contextDraftGeneration','contextDraftKey'].includes(n.name.getText(ast))))).map(n=>n.getText(ast)).join('\n');
const code=ts.transpileModule(`class Probe {${members}};globalThis.Probe=Probe;`,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
function signal<T>(value:T){const f=()=>value;f.set=(v:T)=>{value=v;};f.update=(g:(v:T)=>T)=>{value=g(value);};return f;}
function fixture(){
 const sandbox:any={window:{rift:{}},Uint8Array,Map,Set,requestAnimationFrame:()=>{},localStorage:{removeItem(_key:string){}}};vm.runInNewContext(code,sandbox);
 const p:any=new sandbox.Probe();p.repositoryToken=1;p.contextRepositoryKey=signal('root:comparison');p.workspaceContext=signal({details:'Saved',links:[],resources:[]});p.contextDetailsDraft=signal('');p.contextLinksDraft=signal('');p.contextResourcesDraft=signal<any[]>([]);p.reviewMessage=signal(null);p.contextDialogOpen=signal(false);p.contextPanelOpen=signal(true);p.persistReviewSession=()=>true;p.contextItemCount=()=>p.workspaceContext().resources.length;p.resetContextDraft();return {p,rift:sandbox.window.rift,storage:sandbox.localStorage};
}
function deferred(){let resolve!:(v:any)=>void,reject!:(v:any)=>void;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};}
function clearFixture(){
 const f=fixture(),p=f.p;const method=app.members.find(n=>n.name?.getText(ast)==='clearReviewSession')!;
 for(const [,name] of method.getText(ast).matchAll(/this\.([A-Za-z0-9_]+)/g))if(!(name in p))p[name]=signal(null);
 p.repository=()=>({root:'/synthetic'});p.hideReviewed=()=>false;p.conversations.set([]);p.providerSessionRequest=0;p.sessionListRequest=0;
 p.reviewSessionStorageKey=()=> 'session';p.repositoryConversationsStorageKey=()=> 'conversations';p.legacyNotesStorageKey=()=> 'legacy';
 p.workspaceContext.set({details:'Saved old background',links:['any:old'],resources:[resource('/saved-old')]});p.resetContextDraft();p.contextDetailsDraft.set('Unsaved old background');return f;
}
for(const kind of ['clipboard','picker','native-picker','files','conversion'])for(const outcome of ['resolve','reject'])test(`Clear session fences pending ${kind} ${outcome} and cannot resurrect drafts`,async()=>{
 const {p,rift}=clearFixture(),d=deferred();let pending:Promise<any>;
 if(kind==='clipboard'){rift.saveClipboardImage=()=>d.promise;pending=p.pasteContextImage();}
 else if(kind==='picker'){rift.chooseContextResources=()=>d.promise;pending=p.addContextResources('files');}
 else if(kind==='native-picker'){rift.context={chooseReference:()=>d.promise};pending=p.createContextApi().chooseReference({requestId:'pick',scope:{},kind:'file'}).then((r:any)=>{if(r.ok&&r.value)p.appendContextResource(r.value.resource);});}
 else{let started=false;rift.saveImageAttachment=()=>{started=true;return d.promise;};pending=p.pasteContextResources(pasteEvent(kind==='conversion'?()=>d.promise:undefined));if(kind==='files'){await new Promise(resolve=>setImmediate(resolve));assert.equal(started,true);}}
 const generation=p.contextDraftGeneration;p.clearReviewSession();assert.equal(p.contextDetailsDraft(),'Unsaved old background');assert.equal(p.contextDraftGeneration,generation);
 p.clearReviewSession();p.closeContextWorkspace();p.openContextDialog();
 assert.equal(p.workspaceContext().details,'');assert.equal(p.contextDetailsDraft(),'');assert.equal(p.contextLinksDraft(),'');assert.equal(p.contextResourcesDraft().length,0);assert.ok(p.contextDraftGeneration>generation);
 if(outcome==='reject')d.reject(new Error('OLD_CLEAR_ATTACHMENT_ERROR'));
 else d.resolve(kind==='picker'?[resource('/late')]:kind==='native-picker'?{ok:true,value:{resource:resource('/late')}}:kind==='conversion'?new ArrayBuffer(1):'/late');await pending;
 assert.equal(p.reviewMessage(),'Session cleared');assert.equal(p.contextResourcesDraft().length,0);p.saveWorkspaceContext();assert.equal(p.workspaceContext().details,'');assert.equal(p.workspaceContext().links.length,0);assert.equal(p.workspaceContext().resources.length,0);
});
test('Clear session reports storage removal failure but still invalidates cleared in-memory drafts',async()=>{
 const {p,rift,storage}=clearFixture(),d=deferred();rift.saveClipboardImage=()=>d.promise;const pending=p.pasteContextImage();storage.removeItem=()=>{throw new Error('Storage denied');};p.clearSessionArmed.set(true);p.clearReviewSession();
 assert.match(p.reviewMessage(),/persisted data could not be removed/);assert.equal(p.workspaceContext().details,'');assert.equal(p.contextDetailsDraft(),'');d.resolve('/late');await pending;assert.match(p.reviewMessage(),/persisted data could not be removed/);assert.equal(p.contextResourcesDraft().length,0);
});
const resource=(path:string)=>({path,kind:'file',label:path});
function pasteEvent(arrayBuffer:()=>Promise<any>=async()=>new ArrayBuffer(1)){return{preventDefault(){},clipboardData:{items:[],files:[{name:'old.png',type:'image/png',arrayBuffer}]}};}
for(const kind of ['clipboard','picker','files','conversion','native-picker'])test(`Cancel invalidates pending ${kind} without erasing new edits`,async()=>{
 const {p,rift}=fixture(),d=deferred();let pending:Promise<any>;
 if(kind==='clipboard'){rift.saveClipboardImage=()=>d.promise;pending=p.pasteContextImage();}
 else if(kind==='picker'){rift.chooseContextResources=()=>d.promise;pending=p.addContextResources('files');}
 else if(kind==='native-picker'){rift.context={chooseReference:()=>d.promise};const api=p.createContextApi?.()??rift.context;pending=api.chooseReference({requestId:'pick',scope:{},kind:'file'}).then((r:any)=>{if(r.ok&&r.value)p.appendContextResource(r.value.resource);});}
 else{let started=false;rift.saveImageAttachment=()=>{started=true;return kind==='conversion'?Promise.resolve('/old.png'):d.promise;};pending=p.pasteContextResources(pasteEvent(kind==='conversion'?()=>d.promise:undefined));if(kind==='files'){await new Promise(resolve=>setImmediate(resolve));assert.equal(started,true);}}
 p.resetContextDraft();p.contextDetailsDraft.set('New unrelated edit');p.appendContextResource(resource('/new'));
 d.resolve(kind==='picker'?[resource('/old')]:kind==='native-picker'?{ok:true,value:{resource:resource('/old')}}:kind==='conversion'?new ArrayBuffer(1):'/old.png');await pending;
 assert.deepEqual(Array.from(p.contextResourcesDraft(),(r:any)=>r.path),['/new']);assert.equal(p.contextDetailsDraft(),'New unrelated edit');
});
test('successful Save fences pending work but failed Save retains it and its draft',async()=>{
 for(const success of [true,false]){const {p,rift}=fixture(),d=deferred();rift.saveClipboardImage=()=>d.promise;const pending=p.pasteContextImage();p.contextDetailsDraft.set('Keep draft');p.persistReviewSession=()=>success;p.saveWorkspaceContext();d.resolve('/late');await pending;assert.equal(p.contextResourcesDraft().length,success?0:1);assert.equal(p.contextDetailsDraft(),'Keep draft');}
});
for(const kind of ['clipboard','files','picker','native-picker'])test(`atomic capacity and dedup for ${kind}`,async()=>{
 const {p,rift}=fixture();p.contextResourcesDraft.set(Array.from({length:19},(_,i)=>resource('/'+i)));const queue=[deferred(),deferred()];let index=0;let a:Promise<any>,b:Promise<any>;
 if(kind==='clipboard'){rift.saveClipboardImage=()=>queue[index++].promise;a=p.pasteContextImage();b=p.pasteContextImage();}
 else if(kind==='files'){rift.saveImageAttachment=()=>queue[index++].promise;a=p.pasteContextResources(pasteEvent());b=p.pasteContextResources(pasteEvent());await Promise.resolve();}
 else if(kind==='picker'){rift.chooseContextResources=()=>queue[index++].promise;a=p.addContextResources('files');b=p.addContextResources('files');}
 else{a=queue[0].promise.then(r=>p.appendContextResource(r));b=queue[1].promise.then(r=>p.appendContextResource(r));}
 queue[0].resolve(kind==='picker'?[resource('/20')]:kind==='native-picker'?resource('/20'):'/20');await a;
 queue[1].resolve(kind==='picker'?[resource('/21')]:kind==='native-picker'?resource('/21'):'/21');await b;
 assert.equal(p.contextResourcesDraft().length,20);assert.match(p.reviewMessage(),/up to 20/);assert.equal(p.contextResourcesDraft().at(-1).path,'/20');
 p.appendContextResource(resource('/20'));assert.equal(p.contextResourcesDraft().length,20);p.saveWorkspaceContext();assert.equal(p.workspaceContext().resources.length,20);assert.equal(p.workspaceContext().resources.at(-1).path,'/20');
});
test('batch picker visibly rejects overflow without replacing valid resources',async()=>{const {p,rift}=fixture();p.contextResourcesDraft.set(Array.from({length:19},(_,i)=>resource('/'+i)));rift.chooseContextResources=async()=>[resource('/19'),resource('/20'),resource('/19')];await p.addContextResources('files');assert.equal(p.contextResourcesDraft().length,20);assert.match(p.reviewMessage(),/up to 20/);assert.equal(p.contextResourcesDraft().at(-1).path,'/19');});
for(const kind of ['clipboard','files','conversion','picker','native-picker'])for(const change of ['repository','comparison','cancel'])test(`late ${kind} error ignored after ${change}`,async()=>{
 const {p,rift}=fixture(),d=deferred();let pending:Promise<any>;
 if(kind==='clipboard'){rift.saveClipboardImage=()=>d.promise;pending=p.pasteContextImage();}
 else if(kind==='picker'){rift.chooseContextResources=()=>d.promise;pending=p.addContextResources('files');}
 else if(kind==='native-picker'){rift.context={chooseReference:()=>d.promise};pending=p.createContextApi().chooseReference({requestId:'pick',scope:{},kind:'file'});}
 else{let started=false;rift.saveImageAttachment=()=>{started=true;return d.promise;};pending=p.pasteContextResources(pasteEvent(kind==='conversion'?()=>d.promise:undefined));if(kind==='files'){await new Promise(resolve=>setImmediate(resolve));assert.equal(started,true);}}
 if(change==='repository')p.repositoryToken++;
 if(change==='comparison')p.contextRepositoryKey.set('root:new-comparison');
 if(change==='cancel')p.resetContextDraft();p.reviewMessage.set('Replacement status');d.reject(new Error('Old attachment failed'));await pending;assert.equal(p.reviewMessage(),'Replacement status');
});
test('current attachment errors are reported and retry remains usable',async()=>{const {p,rift}=fixture();rift.saveClipboardImage=async()=>{throw new Error('Current failure');};await p.pasteContextImage();assert.match(p.reviewMessage(),/Current failure/);rift.saveClipboardImage=async()=>'/retry';await p.pasteContextImage();assert.equal(p.contextResourcesDraft().length,1);});
test('close and reopen of editor preserves active draft and pending image',async()=>{const {p,rift}=fixture(),d=deferred();rift.saveClipboardImage=()=>d.promise;const pending=p.pasteContextImage();p.contextDetailsDraft.set('Unsaved');p.closeContextWorkspace();p.ensureContextDraft();p.closeContextDialog();p.openContextDialog();d.resolve('/kept');await pending;assert.equal(p.contextDetailsDraft(),'Unsaved');assert.equal(p.contextResourcesDraft().length,1);});
