import test from 'node:test';import assert from 'node:assert/strict';
import {participation,declaredTypes,injectedTypes,referenceKind,relatedDocs,fileKind} from '../src/main/context-generation/participation';
import {quickFacts} from '../src/main/context-generation/quick-facts';

test('declared and injected types, including the own interface and multi-line primary constructors',()=>{
 const body='internal class EdgesCurrentCompanyFinder(\n    IEdgesClientV1 client,\n    ILogger<EdgesCurrentCompanyFinder> logger) : IEdgesCurrentCompanyFinder\n{}';
 assert.deepEqual(declaredTypes('a/Finder.cs',body),['EdgesCurrentCompanyFinder','IEdgesCurrentCompanyFinder']);
 assert.deepEqual(injectedTypes('a/Finder.cs',body),['IEdgesClientV1']);
 assert.equal(referenceKind('Mod/App/UseCases/SyncLinkedInActivitiesUseCase.cs'),'Use cases');
 assert.equal(referenceKind('Mod/App.Tests/FinderTests.cs'),'Tests');
});

test('participation groups users by kind and finds where dependencies are declared',async()=>{
 const files=[{path:'App/Finder.cs',body:'class Finder(IClient client) : IFinder {}'}];
 const calls:string[][]=[];
 const grep=async(args:string[])=>{calls.push(args);return args.includes('-F')
  ?'App/IFinder.cs:3:public interface IFinder\nApp/UseCases/SyncUseCase.cs:12:  IFinder finder,\nApp/Finder.cs:1:class Finder\nTests/SyncUseCaseTests.cs:8:var f=new Finder(x);\nApp/Thing.cs:2:using Finder;\n'
  :'Client/IClient.cs:5:public partial interface IClient\n';};
 const result=await participation(files,grep,new AbortController().signal);
 assert.equal(calls.length,2);
 assert.deepEqual(result['App/Finder.cs'].usedBy.map(r=>[r.kind,r.path,r.line]),[['Implements','App/IFinder.cs',3],['Use cases','App/UseCases/SyncUseCase.cs',12],['Tests','Tests/SyncUseCaseTests.cs',8]]);
 assert.deepEqual(result['App/Finder.cs'].uses,[{path:'Client/IClient.cs',line:5,name:'IClient',kind:'Services'}]);
});

test('quick risks are concrete, rated and cite lines; a clean file has none',()=>{
 const [risky,clean]=quickFacts([{path:'a/Svc.cs',body:'class Svc {\n void A(){ throw new NotImplementedException(); }\n void B(){ try{}catch{}\n // TODO later\n}'},{path:'b/Ok.cs',body:'class Ok { }'}]);
 assert.deepEqual(risky.risks!.map(r=>[r.severity,r.evidence[0].line]),[['high',2],['medium',3],['low',4]]);
 assert.deepEqual(clean.risks,[]);
});

test('related docs: sources that mention a file types, with an excerpt; unrelated sources are left out',()=>{
 const files=[{path:'Mod/UseCases/RecordActivityUseCase.cs',body:'internal class RecordActivityUseCase {}'},{path:'Mod/Other.cs',body:'class Unmentioned {}'}];
 const sources=[{id:'conf',label:'Retrieved content · Activities spec',body:'Intro\nThe RecordActivityUseCase collapses once-per-day types.\nRecordActivityUseCase again'},{id:'devops',label:'Retrieved content · Work item 123',body:'Nothing relevant here'}];
 const docs=relatedDocs(files,sources);
 assert.deepEqual(Object.keys(docs),['Mod/UseCases/RecordActivityUseCase.cs']);
 assert.deepEqual(docs['Mod/UseCases/RecordActivityUseCase.cs'].map(d=>[d.id,d.name,d.hits,d.excerpt]),[['conf','RecordActivityUseCase',2,'The RecordActivityUseCase collapses once-per-day types.']]);
});
test('fileKind classifies changed files for the Changes kind filter',()=>{
 assert.equal(fileKind('Modules/Crm/App/UseCases/RecordActivityUseCase.cs'),'Use cases');
 assert.equal(fileKind('Modules/Crm/Api/ActivitiesController.cs'),'Endpoints');
 assert.equal(fileKind('Modules/Crm/Tests/ActivitiesControllerTests.cs'),'Tests');
 assert.equal(fileKind('Modules/Crm/Jex.Crm.Domain/Models/Activity.cs'),'Models & contracts');
 assert.equal(fileKind('Modules/Crm/Jex.Crm.Persistence.Sql/Entities/Activity.cs'),'Data access');
 assert.equal(fileKind('src/odd/Thing.cs','Service'),'Services','the agent role fills in when the name says nothing');
 assert.equal(fileKind('AGENTS.md'),'Docs');
});
