export type ChangeStatus = "added" | "modified" | "deleted" | "renamed" | "untracked";
export type ComparisonKind = "working-tree" | "branch" | "commit";

export interface ComparisonOption {
  id: string;
  kind: ComparisonKind;
  label: string;
  detail: string;
}

export interface ComparisonBranch {
  ref: string;
  label: string;
}

export interface ChangedFile {
  path: string;
  binary?: boolean;
  previousPath?: string;
  status: ChangeStatus;
  additions: number;
  deletions: number;
}

export interface RepositorySnapshot {
  root: string;
  name: string;
  branch: string;
  unborn?: boolean;
  baseBranch: string | null;
  targetBranch: string | null;
  targetBranches: ComparisonBranch[];
  comparisonId: string;
  comparisonLabel: string;
  startRevision: string;
  endRevision: string | null;
  includeUntracked: boolean;
  comparisons: ComparisonOption[];
  files: ChangedFile[];
  additions: number;
  deletions: number;
  updatedAt: number;
}

export interface FilePatch {
  path: string;
  patch: string;
  binary: boolean;
}

export interface RepositorySearchMatch {
  line: number;
  text: string;
}

export interface RepositorySearchResult {
  path: string;
  nameMatch: boolean;
  matches: RepositorySearchMatch[];
  preview: string;
  previewStartLine: number;
}

export interface RepositorySearchResponse {
  results: RepositorySearchResult[];
  limited: boolean;
}

export interface RepositoryFileView {
  path: string;
  content: string;
  binary: boolean;
  truncated: boolean;
}

export type AgentId = "opencode" | "claude";
export type AgentMode = "review" | "edit";

export interface AgentOption {
  id: AgentId;
  label: string;
}

export interface AgentSession {
  id: string;
  title: string;
  updatedAt: number;
}

export interface AgentConversationMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AgentConversationHistory {
  id: string;
  title: string;
  model: string | null;
  messages: AgentConversationMessage[];
}

export interface AgentToolEvent {
  id: string;
  name: string;
  status: "running" | "completed" | "failed" | "interrupted";
  detail?: string;
}

export interface AgentRunResult {
  tools: AgentToolEvent[];
  explanation: string;
  sessionId?: string;
  model?: string;
}

export interface ContextResourcePath {
  path: string;
  kind: "file" | "directory";
  label?: string;
}

export interface AgentStreamEvent {
  runId: string;
  result: AgentRunResult;
}

export interface UpdateStatus {
  currentVersion: string;
  latestVersion: string | null;
  releaseNotes: string[];
  updateAvailable: boolean;
  installSupported: boolean;
  error: string | null;
}

export interface GitHubAuthStatus {
  available: boolean;
  authenticated: boolean;
  login: string | null;
}

export interface GitHubIssueResult {
  url: string;
}

export interface PromptSummary {number:number;id:string;viewId:string;label:string;live:boolean;files:ChangedFile[];additions:number;deletions:number;}
export interface RiftApi {
  /** Optional only for older or explicitly synthetic browser bridges. Native desktop exposes it. */
  factory?: import('./factory-api').FactoryApi;
  /** Optional for compatibility with earlier bridges and isolated renderer fixtures. */
  context?: import('./context-workspace').ContextApi;
  remoteContext?: import('./remote-context').RemoteContextApi;
  contextGeneration?: import('./context-generation').ContextGenerationApi;
  gitWorkspace?: import('./git-workspace').GitWorkspaceApi;
  devops?: import('./devops').DevOpsApi;
  terminalSendTracked(id:string,text:string):Promise<void>;
  promptSummaries():Promise<PromptSummary[]>;
  promptPatch(id:string,path:string,viewId:string):Promise<FilePatch>;
  promptFinish():Promise<void>;
  terminalSessions(provider: import('./terminal').TerminalProvider): Promise<AgentSession[]>;
  terminalStart(provider: import('./terminal').TerminalProvider, mode: import('./terminal').TerminalMode, cols: number, rows: number, resumeSessionId?:string,slot?:'terminal'|'review'): Promise<import('./terminal').TerminalState>;
  terminalRead(id: string | null, cursor: number,slot?:'terminal'|'review'): Promise<import('./terminal').TerminalRead>;
  terminalInput(id: string, data: string, paste: boolean,slot?:'terminal'|'review'): Promise<void>;
  terminalResize(id: string, cols: number, rows: number,slot?:'terminal'|'review'): Promise<void>;
  terminalSubmitReview(id:string,text:string):Promise<void>;
  reviewChatSend(input:import('./review-chat').ReviewChatSend):Promise<void>;
  reviewChatRead(revision:number):Promise<import('./review-chat').ReviewChatState|null>;
  reviewChatStop():Promise<void>;
  reviewChatReset():Promise<void>;
  terminalStop(slot?:'terminal'|'review'): Promise<void | {checkpointError:string|null}>;
  platform: "darwin" | "linux" | "win32";
  setTheme(theme: "dark" | "light"): Promise<void>;
  saveImageAttachment(name: string, type: string, data: Uint8Array): Promise<string>;
  saveClipboardImage(): Promise<string | null>;
  saveMarkdown(name: string, content: string): Promise<boolean>;
  readRepositoryFile(path: string): Promise<string>;
  writeRepositoryFile(path: string, content: string, repositoryRoot: string): Promise<void>;
  openRepository(path?: string): Promise<RepositorySnapshot>;
  createRepository?(name: string): Promise<RepositorySnapshot | null>;
  refreshRepository(): Promise<RepositorySnapshot>;
  getFilePatch(path: string, fullFile: boolean): Promise<FilePatch>;
  listRepositoryFiles(): Promise<string[]>;
  searchRepository(query: string): Promise<RepositorySearchResponse>;
  readRepositoryViewFile(path: string): Promise<RepositoryFileView>;
  chooseRepository(): Promise<RepositorySnapshot | null>;
  chooseContextResources(kind: "files" | "directory"): Promise<ContextResourcePath[]>;
  selectComparison(id: string): Promise<RepositorySnapshot>;
  selectTargetBranch(ref: string): Promise<RepositorySnapshot>;
  listAgents(): Promise<AgentOption[]>;
  listAgentModels(id: AgentId): Promise<string[]>;
  listAgentSessions(id: AgentId): Promise<AgentSession[]>;
  getAgentSession(id: AgentId, sessionId: string): Promise<AgentConversationHistory>;
  runAgent(runId: string, id: AgentId, model: string | null, mode: AgentMode, prompt: string, resourcePaths: string[], sessionId?: string): Promise<AgentRunResult>;
  interruptAgent(): Promise<void>;
  cancelAgent(): Promise<void>;
  copyText(text: string): Promise<void>;
  revealRepositoryPath(path: string): Promise<void>;
  checkForUpdate(): Promise<UpdateStatus>;
  installUpdate(): Promise<boolean>;
  getGitHubAuthStatus(): Promise<GitHubAuthStatus>;
  loginGitHub(): Promise<GitHubAuthStatus>;
  createGitHubIssue(title: string, body: string): Promise<GitHubIssueResult>;
  openGitHubIssueInBrowser(title: string, body: string): Promise<void>;
  onRepositoryChanged(listener: (paths: string[]) => void): () => void;
  onAgentEvent(listener: (event: AgentStreamEvent) => void): () => void;
}
