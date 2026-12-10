import type {ContextScope} from './context-workspace';
/** Independent, closed namespace. Never extend the older remote retrieval DTOs. */
export type GenerationProvider='claude'|'codex'|'opencode';
/** Literal CLI argument, never shell syntax. Blank is represented by absence (CLI default unknown). */
export const validGenerationModel=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_./:#@+-]{0,159}$/.test(value);
export const contextRoles=['Contract','Test','Service','UI / API','Model','Data','Config','Other'] as const;
export type ContextRole=typeof contextRoles[number];
export interface ContextEvidence {path?:string;line?:number;sourceId?:string}
export interface ContextClaim {text:string;evidence:ContextEvidence[];uncertainty:string|null}
export interface SemanticFile {path:string;role:ContextRole;what:ContextClaim;purpose:ContextClaim;placement:ContextClaim;watchFor:ContextClaim;/** Agent-authored, cited steps; absent on older saved context. */flows?:ContextClaim[]}
export interface SemanticContext {purpose:ContextClaim;priorities:ContextClaim[];files:SemanticFile[]}
export interface GenerationInventory {skippedFiles?:{path:string;reason:string}[];scope:ContextScope;fingerprint:string;label:string;files:{path:string;lines:number;bytes:number;provenance?:{revision:string|null;side:"preimage"|"end"|"working-tree"}}[];sources:{id:string;label:string;bytes:number}[];backgroundBytes:number}
export interface GenerationSelection {purpose?:'briefing'|'file';targetFile?:string;scope:ContextScope;provider:GenerationProvider;model?:string;allSources?:true;sourceIds:string[];includeBackground:boolean}
export interface GenerationPlan extends GenerationInventory {id:string;provider:GenerationProvider;model?:string;allSources?:true;sourceIds:string[];includeBackground:boolean;callCount?:number;batchCount?:number;expiresAt:number}
export interface GeneratedContext {/** Retained branch Markdown is display-only; never reuse it in provider/future prompts. */briefingStale?:true;/** Actual provider Markdown, generated not verified. */markdown?:string;markdownLocation?:string;coverage?:Pick<GenerationInventory,'files'|'sources'|'backgroundBytes'|'skippedFiles'>;selection:GenerationSelection;id:string;scope:ContextScope;fingerprint:string;label:string;provider:GenerationProvider;createdAt:number;content:SemanticContext;included:boolean}
export interface GenerationState {scope:ContextScope;accepted:GeneratedContext|null;outdated:boolean;providers:{id:GenerationProvider;available:boolean;reason:string}[]}
export type GenerationActivity='compatibility'|'sending'|'waiting'|'validating';
export interface GenerationProgress {activity?:{elapsedMs:number;message:string}[];status?:string;requestId:string;phase:'preparing'|'analysing'|'synthesising'|'checking'|'saving'|'ready';elapsedMs:number;completedCalls:number;totalCalls:number;completedBatches:number;totalBatches:number;completedFiles:number;totalFiles:number}
export const generationMethods=['load','prepare','generate','accept','setIncluded','cancel','progress'] as const;
export const generationChannel=(method:typeof generationMethods[number])=>`rift:context-generation:${method}`;
/** Preload-only bridge constructor. The parent exposes this closed namespace through contextBridge. */
export function createContextGenerationBridge(invoke:(channel:string,input:unknown)=>Promise<any>):ContextGenerationApi {
 return Object.freeze({
  progress:(input)=>invoke(generationChannel('progress'),input),
  load:(input)=>invoke(generationChannel('load'),input),
  prepare:(input)=>invoke(generationChannel('prepare'),input),
  generate:(input)=>invoke(generationChannel('generate'),input),
  accept:(input)=>invoke(generationChannel('accept'),input),
  setIncluded:(input)=>invoke(generationChannel('setIncluded'),input),
  cancel:(input)=>invoke(generationChannel('cancel'),input)
 } satisfies ContextGenerationApi);
}
export interface ContextGenerationApi {
 /** Metadata only; never prepares or reads evidence. Optional for older native bridges. */
 progress?(input:{scope:ContextScope;requestId:string}):Promise<GenerationProgress>;
 load(input:{scope:ContextScope}):Promise<GenerationState>;
 prepare(input:GenerationSelection):Promise<GenerationPlan>;
 generate(input:{scope:ContextScope;planId:string;requestId:string;consent:true}):Promise<GeneratedContext>;
 accept(input:{scope:ContextScope;previewId:string}):Promise<GeneratedContext>;
 setIncluded(input:{scope:ContextScope;included:boolean}):Promise<GeneratedContext>;
 cancel(input:{requestId:string}):Promise<void>;
}
