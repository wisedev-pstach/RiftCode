import type {ContextResourcePath} from './contracts';

/** Existing session-v4 manual context remains the generic authoring source. */
export interface ContextManualData {details:string;links:string[];resources:ContextResourcePath[]}
export type ContextPanelMode='dock'|'full';

/** Optional local-only Context boundary. Paths never grant read authority. */
export interface ContextScope {repositoryToken:string;comparisonToken:string}
export interface ContextScopedRequest {scope:ContextScope;requestId:string}
export interface ContextRequest extends ContextScopedRequest {featureId:string|null}
export interface ContextIssue {code:string;message:string;sourceId?:string}
export type ContextResult<T> =
 | {ok:true;requestId:string;scope:ContextScope;snapshotId:string;value:T;issues:ContextIssue[]}
 | {ok:false;requestId:string;code:'stale'|'invalid'|'unavailable'|'cancelled';message:string};
export interface ContextSource {
 id:string;label:string;kind:'text'|'link'|'file'|'directory';
 origin:'manual'|'repository'|'picked-reference';
 state:'reference-only'|'readable'|'unsupported'|'unavailable';
 detail:string;
 /** Only explicit native-picked references may carry a resource for legacy Save. */
 resource?:ContextResourcePath;
}
export interface ContextDocumentRef {id:string;label:string;line?:number}
export interface ContextFeatureOption {id:string;title:string;sourceLabel:string}
export interface ContextFeature {
 id:string;title:string;branch:string|null;documents:ContextDocumentRef[];
}
export interface ContextCatalog {
 features:ContextFeatureOption[];selectedFeatureId:string|null;
 selectionReason:'explicit'|'branch'|'active'|'single'|'none';sources:ContextSource[];
}
export interface ContextDeclaration {
 name:string;kind:'class'|'interface'|'record'|'struct'|'enum'|'type'|'function'|'value';
 summary:string|null;bases:string[];members:string[];properties:number;
}
export interface ContextTask {
 id:string;done:boolean;story:string|null;text:string;
 matchedOn:'path'|'file name'|'class name';fileCount:number;doc:ContextDocumentRef;
}
export interface ContextStory {id:string;title:string;priority:string|null;summary:string;doc:ContextDocumentRef}
export interface ContextRequirement {id:string;text:string;via:string[];doc:ContextDocumentRef}
export interface ContextComponent {name:string;section:string;text:string;exact:boolean;alsoIn:string[];doc:ContextDocumentRef}
export interface ContextChainNode {id:string;label:string;hit:boolean}
export interface ContextChainEdge {from:string;to:string;label:string;step:string|null;dashed:boolean}
export interface ContextChain {
 title:string;nodes:ContextChainNode[];edges:ContextChainEdge[];
 layers:{title:string;nodes:string[]}[];doc:ContextDocumentRef;
}
export interface ContextDecision {id:string;text:string;via:string;doc:ContextDocumentRef}
export interface ContextCodeReference {name:string;path:string;line:number;kind:string;test:boolean;note?:string}
export interface ContextRelations {
 status:'available'|'partial'|'unsupported';method:'syntax-reference'|'text-reference'|'none';
 indexedAt:number|null;incoming:ContextCodeReference[];incoming2:ContextCodeReference[];
 outgoing:ContextCodeReference[];limitations:string[];
}
export interface ContextFileSignals {
 path:string;score:number;level:'low'|'medium'|'high';reasons:string[];changeLines:number;
 references:number|null;tests:number|null;dataAccess:boolean|null;limitations:string[];
}
export interface ContextShortSummary {
 what:string[];purpose:string[];place:string[];watch:string[];sources:ContextDocumentRef[];
}
export interface ContextFile {
 path:string;layer:string;declarations:ContextDeclaration[];typeNames:string[];
 feature:ContextFeature|null;tasks:ContextTask[];stories:ContextStory[];
 requirements:ContextRequirement[];components:ContextComponent[];chains:ContextChain[];
 decisions:ContextDecision[];short:ContextShortSummary;relations:ContextRelations;
 signals:ContextFileSignals;
}
export interface ContextReviewStep {
 path:string;name:string;layer:string;chainStep:string|null;tasks:string[];alsoIn:string[];test:boolean;
}
export interface ContextReviewGroup {
 key:string;kind:'phase'|'story'|'unmapped'|'layer';title:string;goal:string;
 story:ContextStory|null;steps:ContextReviewStep[];
}
export interface ContextBriefing {
 feature:ContextFeature|null;summary:{text:string;source:ContextDocumentRef}|null;
 groups:ContextReviewGroup[];chains:ContextChain[];decisions:ContextDecision[];
 totals:{changed:number;mapped:number;unmapped:number;tests:number};
 signals:{coverage:'partial'|'available';files:ContextFileSignals[]};
 documents:ContextDocumentRef[];
}
export interface ContextDocument {id:string;label:string;content:string;format:'markdown'|'text';truncated:boolean;focusLine:number|null}
export interface ContextReferenceSelection {referenceId:string;label:string;resource:ContextResourcePath}
export interface ContextApi {
 discover(input:{requestId:string}):Promise<ContextResult<ContextCatalog>>;
 briefing(input:ContextRequest):Promise<ContextResult<ContextBriefing>>;
 file(input:ContextRequest&{path:string}):Promise<ContextResult<ContextFile>>;
 document(input:ContextScopedRequest&{documentId:string}):Promise<ContextResult<ContextDocument>>;
 chooseReference(input:ContextScopedRequest&{kind:'file'|'directory'}):Promise<ContextResult<ContextReferenceSelection|null>>;
 forgetReference(input:ContextScopedRequest&{referenceId:string}):Promise<ContextResult<null>>;
 refresh(input:ContextScopedRequest):Promise<ContextResult<ContextCatalog>>;
 cancel(input:{requestId:string}):Promise<void>;
}
