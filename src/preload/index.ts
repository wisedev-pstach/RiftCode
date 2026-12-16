import { contextBridge, ipcRenderer } from "electron";
import type { RiftApi } from "../shared/contracts";

const api: RiftApi = {
  factory: {
    load:()=>ipcRenderer.invoke('factory:load'),
    saveDraft:input=>ipcRenderer.invoke('factory:save-draft',input),
    generate:input=>ipcRenderer.invoke('factory:generate',input),
    planningProgress:()=>ipcRenderer.invoke('factory:planning-progress'),
    runProgress:()=>ipcRenderer.invoke('factory:run-progress'),
    taskActivity:taskId=>ipcRenderer.invoke('factory:task-activity',taskId),
    chooseContextFolder:()=>ipcRenderer.invoke('factory:choose-context-folder'),
    saveContextDocument:input=>ipcRenderer.invoke('factory:save-context-document',input),
    contextChat:{
      send:input=>ipcRenderer.invoke('factory:context-chat-send',input),
      read:revision=>ipcRenderer.invoke('factory:context-chat-read',revision),
      stop:()=>ipcRenderer.invoke('factory:context-chat-stop'),
      reset:()=>ipcRenderer.invoke('factory:context-chat-reset')
    },
    approve:input=>ipcRenderer.invoke('factory:approve',input),
    approveAndStart:input=>ipcRenderer.invoke('factory:approve-and-start',input),
    start:()=>ipcRenderer.invoke('factory:start'),
    stop:()=>ipcRenderer.invoke('factory:stop'),
    review:input=>ipcRenderer.invoke('factory:review',input),
    rework:id=>ipcRenderer.invoke('factory:rework',id),
    readRevision:id=>ipcRenderer.invoke('factory:revision',id),
    readArtifact:id=>ipcRenderer.invoke('factory:artifact',id)
  },
  gitWorkspace: Object.freeze({
    load: input => ipcRenderer.invoke('git-workspace:load',input),
    execute: input => ipcRenderer.invoke('git-workspace:execute',input),
    cancel: input => ipcRenderer.invoke('git-workspace:cancel',input)
  } satisfies NonNullable<RiftApi['gitWorkspace']>),
  devops: Object.freeze({
    status: () => ipcRenderer.invoke('devops:status'),
    login: () => ipcRenderer.invoke('devops:login'),
    pullRequests: () => ipcRenderer.invoke('devops:pull-requests'),
    checkout: input => ipcRenderer.invoke('devops:checkout', input),
    threads: input => ipcRenderer.invoke('devops:threads', input),
    contextFile: input => ipcRenderer.invoke('devops:context-file', input),
    push: input => ipcRenderer.invoke('devops:push', input)
  } satisfies NonNullable<RiftApi['devops']>),
  contextGeneration: Object.freeze({
    progress: input => ipcRenderer.invoke('rift:context-generation:progress',input),
    load: input => ipcRenderer.invoke('rift:context-generation:load',input),
    resumeBackground: input => ipcRenderer.invoke('rift:context-generation:resumeBackground',input),
    prepare: input => ipcRenderer.invoke('rift:context-generation:prepare',input),
    generate: input => ipcRenderer.invoke('rift:context-generation:generate',input),
    accept: input => ipcRenderer.invoke('rift:context-generation:accept',input),
    setIncluded: input => ipcRenderer.invoke('rift:context-generation:setIncluded',input),
    cancel: input => ipcRenderer.invoke('rift:context-generation:cancel',input)
  } satisfies NonNullable<RiftApi['contextGeneration']>),
  remoteContext: {
    load: input => ipcRenderer.invoke('remote-context:load', input),
    importConnections: input => ipcRenderer.invoke('remote-context:import-connections', input),
    addHttpConnection: input => ipcRenderer.invoke('remote-context:add-http-connection', input),
    addAzureCliConnection: input => ipcRenderer.invoke('remote-context:add-azure-cli-connection', input),
    connect: input => ipcRenderer.invoke('remote-context:connect', input),
    authorize: input => ipcRenderer.invoke('remote-context:authorize', input),
    fetch: input => ipcRenderer.invoke('remote-context:fetch', input),
    setIncluded: input => ipcRenderer.invoke('remote-context:set-included', input),
    removeSource: input => ipcRenderer.invoke('remote-context:remove-source', input),
    forgetConnection: input => ipcRenderer.invoke('remote-context:forget-connection', input),
    cancel: input => ipcRenderer.invoke('remote-context:cancel', input)
  },
  context: {
    discover: input => ipcRenderer.invoke('context-workspace:discover', input),
    briefing: input => ipcRenderer.invoke('context-workspace:briefing', input),
    file: input => ipcRenderer.invoke('context-workspace:file', input),
    document: input => ipcRenderer.invoke('context-workspace:document', input),
    chooseReference: input => ipcRenderer.invoke('context-workspace:choose-reference', input),
    forgetReference: input => ipcRenderer.invoke('context-workspace:forget-reference', input),
    refresh: input => ipcRenderer.invoke('context-workspace:refresh', input),
    cancel: input => ipcRenderer.invoke('context-workspace:cancel', input)
  },
  platform: process.platform as RiftApi["platform"],
  terminalSendTracked:(id,text)=>ipcRenderer.invoke('terminal:send-tracked',id,text),
  promptSummaries:()=>ipcRenderer.invoke('prompt:summaries'),
  promptPatch:(id,path,viewId)=>ipcRenderer.invoke('prompt:patch',id,path,viewId),
  promptFinish:()=>ipcRenderer.invoke('prompt:finish'),
  terminalSessions: provider => ipcRenderer.invoke('terminal:sessions', provider),
  terminalStart: (provider, mode, cols, rows, resumeSessionId, slot) => ipcRenderer.invoke('terminal:start', provider, mode, cols, rows, resumeSessionId, slot),
  terminalRead: (id, cursor, slot) => ipcRenderer.invoke('terminal:read', id, cursor, slot),
  terminalInput: (id, data, paste, slot) => ipcRenderer.invoke('terminal:input', id, data, paste, slot),
  terminalResize: (id, cols, rows, slot) => ipcRenderer.invoke('terminal:resize', id, cols, rows, slot),
  terminalSubmitReview:(id,text)=>ipcRenderer.invoke('terminal:submit-review',id,text),
  reviewChatSend:input=>ipcRenderer.invoke('review-chat:send',input),
  reviewChatRead:revision=>ipcRenderer.invoke('review-chat:read',revision),
  reviewChatStop:()=>ipcRenderer.invoke('review-chat:stop'),
  reviewChatReset:()=>ipcRenderer.invoke('review-chat:reset'),
  terminalStop: (slot) => ipcRenderer.invoke('terminal:stop',slot),
  setTheme: (theme) => ipcRenderer.invoke("window:set-theme", theme),
  saveImageAttachment: (name, type, data) => ipcRenderer.invoke("attachment:save-image", name, type, data),
  saveClipboardImage: () => ipcRenderer.invoke("context:paste-image"),
  saveMarkdown: (name, content) => ipcRenderer.invoke("review:save-markdown", name, content),
  readRepositoryFile: (path) => ipcRenderer.invoke("repository:read-file", path),
  writeRepositoryFile: (path, content, repositoryRoot) => ipcRenderer.invoke("repository:write-file", path, content, repositoryRoot),
  openRepository: (path) => ipcRenderer.invoke("repository:open", path),
  createRepository: (name) => ipcRenderer.invoke('repository:create', name),
  refreshRepository: () => ipcRenderer.invoke("repository:refresh"),
  getFilePatch: (path, fullFile) => ipcRenderer.invoke("repository:patch", path, fullFile),
  listRepositoryFiles: () => ipcRenderer.invoke("repository:list-files"),
  searchRepository: (query) => ipcRenderer.invoke("repository:search", query),
  readRepositoryViewFile: (path) => ipcRenderer.invoke("repository:read-view-file", path),
  chooseRepository: () => ipcRenderer.invoke("repository:choose"),
  chooseContextResources: (kind) => ipcRenderer.invoke("context:choose-resources", kind),
  selectComparison: (id) => ipcRenderer.invoke("repository:compare", id),
  selectTargetBranch: (ref) => ipcRenderer.invoke("repository:target-branch", ref),
  listAgents: () => ipcRenderer.invoke("agent:list"),
  listAgentModels: (id) => ipcRenderer.invoke("agent:models", id),
  listAgentSessions: (id) => ipcRenderer.invoke("agent:sessions", id),
  getAgentSession: (id, sessionId) => ipcRenderer.invoke("agent:session", id, sessionId),
  runAgent: (runId, id, model, mode, prompt, resourcePaths, sessionId) => ipcRenderer.invoke("agent:run", runId, id, model, mode, prompt, resourcePaths, sessionId),
  interruptAgent: () => ipcRenderer.invoke("agent:interrupt"),
  cancelAgent: () => ipcRenderer.invoke("agent:cancel"),
  copyText: (text) => ipcRenderer.invoke("clipboard:write", text),
  revealRepositoryPath: (path) => ipcRenderer.invoke("repository:reveal", path),
  checkForUpdate: () => ipcRenderer.invoke("update:check"),
  installUpdate: () => ipcRenderer.invoke("update:install"),
  getGitHubAuthStatus: () => ipcRenderer.invoke("github:auth-status"),
  loginGitHub: () => ipcRenderer.invoke("github:login"),
  createGitHubIssue: (title, body) => ipcRenderer.invoke("github:create-issue", title, body),
  openGitHubIssueInBrowser: (title, body) => ipcRenderer.invoke("github:open-issue", title, body),
  onRepositoryChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, paths: string[]): void => listener(paths);
    ipcRenderer.on("repository:changed", handler);
    return () => ipcRenderer.removeListener("repository:changed", handler);
  },
  onAgentEvent: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, value: Parameters<typeof listener>[0]): void => listener(value);
    ipcRenderer.on("agent:event", handler);
    return () => ipcRenderer.removeListener("agent:event", handler);
  }
};

contextBridge.exposeInMainWorld("rift", api);
