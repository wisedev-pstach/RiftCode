import type {FactoryArtifact,FactoryChangedFile,FactoryTaskRevision} from './factory';
import type {FactoryProvider,FactoryProviderConsent} from './factory-provider';
import type {VerificationCommandDTO,VerificationReceipt} from './factory-verification';
import type {ReviewChatApi} from './review-chat';

/** Inputs are untrusted. Native service parses exact keys, limits and current revisions before I/O. */
export interface FactoryTaskInput {
  id:string;
  title:string;
  description:string;
  acceptanceCriteria:string[];
  dependencies:string[];
  pathScope:string[];
  testCommandIds:string[];
  comment?:string;
}
export interface FactoryDraftInput {
  title:string;
  requirements:string;
  architecture:string;
  diagram:string;
  tasks:FactoryTaskInput[];
  commands:VerificationCommandDTO[];
  sources?:FactoryContextSource[];
}
export type FactoryContextSource =
  {kind:'link';url:string} |
  {kind:'folder';id:string;label:string} |
  {kind:'markdown';id:string;label:string};
export const MAX_FACTORY_CONTEXT_SOURCES=12;
export const MAX_FACTORY_CONTEXT_MARKDOWN_BYTES=24*1024;
export const MAX_FACTORY_REVIEW_COMMENT_BYTES=16*1024;
export function hasFactoryBrief(draft:FactoryDraftInput):boolean{
  return !!draft.requirements.trim()||!!draft.sources?.length;
}
export interface FactoryContextDocumentInput {
  draft:FactoryDraftInput;
  draftRevision:number;
  markdown:string;
}
export function validFactoryContextLink(value:string):boolean{
  if(value.length>4096||/[\x00-\x20\x7f]/.test(value)||!/^https?:\/\//i.test(value))return false;
  try{
    const url=new URL(value);
    return !!url.hostname&&!url.username&&!url.password;
  }catch{return false;}
}
export type FactoryPlanningStage='reading-context'|'checking-provider'|'drafting'|'validating'|'saving';
export interface FactoryPlanningProgress {
  stage:FactoryPlanningStage;
  lastOutputAt:number|null;
}
export interface FactoryApprovalInput {
  draftRevision:number;
  provider:FactoryProvider;
  consents:FactoryProviderConsent[];
  maxTaskAttempts:number;
  maxRunMs:number;
  createFeatureBranch?:true;
}
interface FactoryGenerationOptions {
  instruction:string;
  provider:FactoryProvider;
  consents:FactoryProviderConsent[];
}
export type FactoryProjectKind = 'feature' | 'project';
export type FactoryGenerateInput = FactoryGenerationOptions & (
  {stage:'requirements'|'architecture'|'plan'} |
  {stage:'implementation-plan'; kind:FactoryProjectKind; keepTasks:boolean; draftRevision:number}
);
export interface FactoryReviewInput {
  revisionId:string;
  decision:'accepted'|'changesrequested';
  comment:string;
  startRework?:true;
}
export interface FactoryProviderStatus {
  provider:FactoryProvider;
  available:boolean;
  version:string|null;
  supported:boolean;
  reason:string;
}
export type FactoryTaskStatus='pending'|'implementing'|'verifying'|'repairing'|'readyforreview'|'blocked'|'failed'|'stopped'|'interrupted';
export interface FactoryTaskCompletion {
  summary:string;
  reworked:boolean;
}
export interface FactoryTaskProgress {
  id:string;
  title:string;
  status:FactoryTaskStatus;
  attempts:number;
  message:string;
  completion?:FactoryTaskCompletion;
}
export interface FactorySnapshotProgress {
  stage:'reading'|'saving';
  completed:number;
  total:number;
}
export interface FactoryRunProgress {
  runState:'running'|'stopping';
  activeTaskId:string|null;
  tasks:FactoryTaskProgress[];
  startedAt:number;
  stage:'checking-provider'|'workspace-snapshot'|'implementing'|'verifying'|'repairing'|'saving-review';
  snapshot?:FactorySnapshotProgress;
  checks?:{completed:number;total:number};
  lastOutputAt?:number;
}
export interface FactoryTaskActivityEntry {
  id:number;
  label:string;
  detail?:string;
  result?:string;
  status?:'running'|'done'|'failed'|'stopped';
}
export interface FactoryReviewSummary {
  id:string;
  taskId:string;
  title:string;
  createdAt:string;
  files:number;
  checksPassed:boolean;
  decision:'unreviewed'|'accepted'|'changesrequested';
  previousRevisionId:string|null;
  implementationSummary?:string;
  branch?:string;
}
export interface FactoryWorkspaceView {
  workspaceId:string;
  repositoryRoot:string;
  draft:FactoryDraftInput;
  draftRevision:number;
  approvedRevision:number|null;
  approval:FactoryApprovalInput|null;
  runState:'idle'|'running'|'stopping'|'completed'|'blocked'|'failed'|'stopped'|'interrupted';
  activeTaskId:string|null;
  message:string;
  cleanupUnconfirmed?:boolean;
  tasks:FactoryTaskProgress[];
  reviews:FactoryReviewSummary[];
  artifacts:FactoryArtifact[];
  providers:FactoryProviderStatus[];
}
export interface FactoryReviewView {
  summary:FactoryReviewSummary;
  revision:FactoryTaskRevision;
  changes:FactoryChangedFile[];
  receipts:VerificationReceipt[];
  artifacts:FactoryArtifact[];
  /** Bounded previews of saved text patches for the review workspace. */
  patches?:FactoryArtifactView[];
  fileStats?:{path:string;additions:number;deletions:number}[];
}
export interface FactoryArtifactView {record:FactoryArtifact;content:string}
/** Main owns repository/storage/executable paths and actual receipt creation. */
export interface FactoryApi {
  load():Promise<FactoryWorkspaceView>;
  saveDraft(input:FactoryDraftInput):Promise<FactoryWorkspaceView>;
  generate(input:FactoryGenerateInput):Promise<FactoryWorkspaceView>;
  planningProgress?():Promise<FactoryPlanningProgress|null>;
  runProgress?():Promise<FactoryRunProgress|null>;
  taskActivity?(taskId:string):Promise<FactoryTaskActivityEntry[]>;
  chooseContextFolder?():Promise<Extract<FactoryContextSource,{kind:'folder'}>|null>;
  contextChat?:ReviewChatApi;
  saveContextDocument?(input:FactoryContextDocumentInput):Promise<FactoryWorkspaceView>;
  approve(input:FactoryApprovalInput):Promise<FactoryWorkspaceView>;
  approveAndStart?(input:FactoryApprovalInput):Promise<FactoryWorkspaceView>;
  start():Promise<FactoryWorkspaceView>;
  stop():Promise<FactoryWorkspaceView>;
  review(input:FactoryReviewInput):Promise<FactoryWorkspaceView>;
  rework(revisionId:string):Promise<FactoryWorkspaceView>;
  readRevision(revisionId:string):Promise<FactoryReviewView>;
  readArtifact(artifactId:string):Promise<FactoryArtifactView>;
}
