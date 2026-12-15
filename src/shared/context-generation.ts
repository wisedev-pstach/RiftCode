import type {ContextScope} from './context-workspace';
/** Independent, closed namespace. Never extend the older remote retrieval DTOs. */
export type GenerationProvider='claude'|'codex'|'opencode';
/** Literal CLI argument, never shell syntax. Blank is represented by absence (CLI default unknown). */
export const validGenerationModel=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_./:#@+-]{0,159}$/.test(value);
export const contextRoles=['Contract','Test','Service','UI / API','Model','Data','Config','Other'] as const;
export type ContextRole=typeof contextRoles[number];
export interface ContextEvidence {path?:string;line?:number;sourceId?:string}
export interface ContextClaim {text:string;evidence:ContextEvidence[];uncertainty:string|null}
export const riskSeverities=['high','medium','low'] as const;
export type RiskSeverity=typeof riskSeverities[number];
export interface ContextRisk extends ContextClaim {severity:RiskSeverity}
export interface SemanticFile {path:string;role:ContextRole;what:ContextClaim;purpose:ContextClaim;placement:ContextClaim;/** Older single risk note; newer files also carry `risks`. */watchFor:ContextClaim;/** Agent-authored, cited steps; absent on older saved context. */flows?:ContextClaim[];/** Only real, concrete risks, most severe first; empty when none. */risks?:ContextRisk[];/** Acceptance criteria / FR / NFR from the provided Context that this file helps satisfy. */requirements?:ContextClaim[]}
/** A place in the repository that uses, or is used by, a file. Found locally with git grep, no model call. */
export interface FileReference {path:string;line:number;name:string;kind:string}
/** A provided source (Confluence page, work item, notes…) that mentions a changed file's types or name. */
export interface RelatedDoc {id:string;label:string;name:string;excerpt:string;hits:number}
export interface FileParticipation {usedBy:FileReference[];uses:FileReference[];docs?:RelatedDoc[]}
export interface SemanticContext {purpose:ContextClaim;priorities:ContextClaim[];files:SemanticFile[]}
export interface GenerationInventory {skippedFiles?:{path:string;reason:string}[];scope:ContextScope;fingerprint:string;label:string;files:{path:string;lines:number;bytes:number;digest?:string;provenance?:{revision:string|null;side:"preimage"|"end"|"working-tree"}}[];sources:{id:string;label:string;bytes:number}[];backgroundBytes:number}
export interface GenerationSelection {/** Explicit user request to recreate a saved file explanation. Never stored. */refresh?:true;purpose?:'briefing'|'file';targetFile?:string;scope:ContextScope;provider:GenerationProvider;model?:string;allSources?:true;sourceIds:string[];includeBackground:boolean}
export interface GenerationPlan extends GenerationInventory {id:string;provider:GenerationProvider;model?:string;allSources?:true;sourceIds:string[];includeBackground:boolean;callCount?:number;batchCount?:number;expiresAt:number}
export interface GeneratedContext {/** Retained branch Markdown is display-only; never reuse it in provider/future prompts. */briefingStale?:true;/** A provider rate limit paused the saved briefing's file queue. */backgroundPaused?:true;/** Actual provider Markdown, generated not verified. */markdown?:string;markdownLocation?:string;coverage?:Pick<GenerationInventory,'files'|'sources'|'backgroundBytes'|'skippedFiles'>;selection:GenerationSelection;id:string;scope:ContextScope;fingerprint:string;label:string;provider:GenerationProvider;createdAt:number;content:SemanticContext;included:boolean}
export interface GenerationState {scope:ContextScope;accepted:GeneratedContext|null;outdated:boolean;providers:{id:GenerationProvider;available:boolean;reason:string}[];/** Instant local summaries (no model call) for files without an agent explanation yet. */quickFiles?:SemanticFile[];/** Background file explanations after the briefing. */background?:{done:number;total:number;running:boolean;rateLimited?:true};/** How each changed file is used in the repository, keyed by path. */participation?:Record<string,FileParticipation>;/** Kind of every covered file (use cases, endpoints, tests…) once a briefing exists, keyed by path. */kinds?:Record<string,string>}
export type GenerationActivity='compatibility'|'sending'|'waiting'|'validating';
export interface GenerationProgress {activity?:{elapsedMs:number;message:string}[];status?:string;requestId:string;phase:'preparing'|'analysing'|'synthesising'|'checking'|'saving'|'ready';elapsedMs:number;completedCalls:number;totalCalls:number;completedBatches:number;totalBatches:number;completedFiles:number;totalFiles:number}
export const generationMethods=['load','prepare','generate','accept','setIncluded','cancel','progress','resumeBackground'] as const;
export const generationChannel=(method:typeof generationMethods[number])=>`rift:context-generation:${method}`;
/** Preload-only bridge constructor. The parent exposes this closed namespace through contextBridge. */
export function createContextGenerationBridge(invoke:(channel:string,input:unknown)=>Promise<any>):ContextGenerationApi {
 return Object.freeze({
  progress:(input)=>invoke(generationChannel('progress'),input),
  load:(input)=>invoke(generationChannel('load'),input),
  resumeBackground:(input)=>invoke(generationChannel('resumeBackground'),input),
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
 resumeBackground?(input:{scope:ContextScope;consent:true}):Promise<void>;
 prepare(input:GenerationSelection):Promise<GenerationPlan>;
 generate(input:{scope:ContextScope;planId:string;requestId:string;consent:true}):Promise<GeneratedContext>;
 accept(input:{scope:ContextScope;previewId:string}):Promise<GeneratedContext>;
 setIncluded(input:{scope:ContextScope;included:boolean}):Promise<GeneratedContext>;
 cancel(input:{requestId:string}):Promise<void>;
}
