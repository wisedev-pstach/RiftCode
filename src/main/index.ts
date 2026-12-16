import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, net, safeStorage, shell } from "electron";
import { execFile, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, statSync, watch, type FSWatcher } from "node:fs";
import { mkdir, open, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { promisify } from "node:util";
import { delimiter, dirname, join, resolve, sep } from "node:path";
import { listRepositoryFiles, loadFilePatch, loadRepository, readRepositoryViewFile, safeRepositoryFile, searchRepository, withoutIgnoredPaths } from "./git";
import type { IpcMainInvokeEvent } from "electron";
import type { AgentConversationHistory, AgentConversationMessage, AgentId, AgentMode, AgentOption, AgentRunResult, AgentSession, AgentStreamEvent, AgentToolEvent, GitHubAuthStatus, GitHubIssueResult, RepositorySnapshot, UpdateStatus } from "../shared/contracts";
import versionManifest from "../../version.json";
import { TerminalWorkspace } from './terminal-workspace';
import { terminalLaunch, terminalEnvironment } from './terminal-service';
import {ReviewChatService} from './review-chat/service';
import {prepareActivityLaunch} from './terminal-activity';
import type { TerminalProvider } from '../shared/terminal';
import { assertTerminalProvider, providerArgs, openCodeInteractiveArgs } from '../shared/terminal';
import { listTerminalSessions, listOpenCodeSessions } from './terminal-sessions';
import { previewUserData } from './preview';
import {FactoryManager} from './factory/manager';
import {createLocalRepository} from './create-repository';
import {assertRepositoryName} from '../shared/repository-name';
import {registerFactoryIpc} from './factory/ipc';
import { installLogging, logInfo } from './logging';
import { createModificationFilter, type ModificationFilter } from './repository-watch';
import { ContextManager, type ContextBinding } from './context-manager';
import { createContextService } from './context/service';
import { registerContextWorkspaceIpc } from './context-ipc';
import { RemoteContextManager } from './remote-context/manager';
import { createRemoteContextService, remoteDriverIsCurrent } from './remote-context/service';
import { createRemoteDriver } from './remote-context/driver';
import { registerRemoteContextIpc } from './remote-context/ipc';
import {registerGitWorkspaceIpc} from './git-workspace/ipc';
import {createDevOpsService} from './devops/service';
import {runGit} from './git-workspace/process';
import {createGitWorkspaceService, type GitBinding} from './git-workspace/service';
import type {GitWorkspaceApi} from '../shared/git-workspace';
import type {ReviewChatApi} from '../shared/review-chat';
import {GenerationManager} from './context-generation/manager';
import {createNativeGenerationService} from './context-generation/native';
import {parseSavedGenerationContext,manualGenerationSources} from './context-generation/manual-evidence';
import {createProviderManagedAdapter} from './context-generation/provider-adapter';
import {registerGenerationHandlers} from './context-generation/bridge';
import type { ContextProvider, RemoteConnection } from '../shared/remote-context';
const previewDirectory = previewUserData(process.argv, app.getPath('appData'));
if (previewDirectory) { mkdirSync(previewDirectory, {recursive:true}); app.setPath('userData',previewDirectory); app.setName('Rift Preview'); }
installLogging(join(app.getPath('userData'), 'logs'));
async function resolveTerminalCommand(provider:TerminalProvider):Promise<string|null> {
  await shellPathReady;
  try {
    const found = await execute(process.platform === 'win32' ? 'where.exe' : 'which', [provider]);
    return found.split(/\r?\n/).find(path => process.platform !== 'win32' || /\.(exe|cmd|bat)$/i.test(path)) ?? null;
  } catch { return null; }
}
async function terminalMetadataCommand(command:string,args:string[],root:string):Promise<string> {
  const launch=terminalLaunch(command,args);
  const result=await promisify(execFile)(launch.file,typeof launch.args==='string'?[launch.args]:launch.args,{cwd:root,env:terminalEnvironment(),timeout:5000,maxBuffer:1024*1024,windowsHide:true,windowsVerbatimArguments:typeof launch.args==='string'});
  return result.stdout;
}
async function providerSessions(root:string,provider:TerminalProvider):Promise<AgentSession[]> {
  assertTerminalProvider(provider);
  if(provider!=='opencode')return listTerminalSessions(root,provider);
  return listOpenCodeSessions(root,async()=>{
    const command=await resolveTerminalCommand(provider);
    if(!command)throw new Error('OpenCode is not installed.');
    return terminalMetadataCommand(command,['session','list','--format','json'],root);
  });
}
const terminals = new TerminalWorkspace(resolveTerminalCommand,providerSessions,async(provider,mode,id,command,root,binding)=>{
  if(provider==='opencode'){
    const args=openCodeInteractiveArgs(mode,id,await terminalMetadataCommand(command,['--help'],root));
    if(!args.includes('--standalone'))return args;
    const resources=app.isPackaged?process.resourcesPath:join(app.getAppPath(),'resources');
    return {args,openCodePlugin:join(resources,'opencode')};
  }
  const args=providerArgs(provider,mode,id);
  // Optional observation only at explicit Start; never probe accounts/models, edit user config or auto-trust hooks.
  if(/\.(cmd|bat)$/i.test(command))return args;
  try{
    // Claude advertises additive settings input in bounded --help; do not gate updates
    // on a version. Help is not a hook-schema validator: callbacks remain best-effort.
    const text=await terminalMetadataCommand(command,[provider==='claude'?'--help':'--version'],root);
    const version=provider==='claude'?'':text.match(/(?:^|\s)(\d+\.\d+\.\d+)(?:\s|$)/)?.[1]??'';
    return await prepareActivityLaunch({provider,version,help:provider==='claude'?text:undefined,command,args,root,binding,resumeSessionId:id});
  }catch{return args;}
});

const terminal=terminals.terminal;
const reviewChatOptions={resolveCommand:resolveTerminalCommand,sessions:providerSessions,environment:()=>({...terminalEnvironment(),NO_COLOR:'1'}),help:(command:string,root:string)=>terminalMetadataCommand(command,['--help'],root)};
const reviewChat=new ReviewChatService(reviewChatOptions);
const featureChat=new ReviewChatService(reviewChatOptions);
const resetSessions=()=>{terminals.reset();reviewChat.reset();featureChat.reset();};

function agentSessionTitle(prompt: string): string {
  const line = prompt.split(/\r?\n/).map((part) => part.trim()).find((part) => part && !part.startsWith("#"));
  return (line || "Rift conversation").replace(/\s+/g, " ").slice(0, 80);
}

const AGENTS: Readonly<Record<AgentId, { label: string; args: (prompt: string, model: string | null, mode: AgentMode, sessionId: string | undefined, resourcePaths: string[]) => string[]; promptViaStdin?: boolean }>> = {
  opencode: { label: "OpenCode", args: (prompt, model, mode, sessionId, resourcePaths) => ["run", "--pure", "--agent", mode === "edit" ? "build" : "plan", "--format", "json", ...(model ? ["--model", model] : []), ...(sessionId ? ["--session", sessionId] : []), ...resourcePaths.filter((path) => !statSync(path).isDirectory()).flatMap((path) => ["--file", path]), "--", prompt] },
  claude: {
    label: "Claude Code",
    args: (prompt, model, mode, sessionId, resourcePaths) => ["--print", "--verbose", "--output-format", "stream-json", "--include-partial-messages", "--permission-mode", mode === "edit" ? "default" : "plan", "--tools", mode === "edit" ? "Read,Grep,Glob,Bash,Edit,Write" : "Read,Grep,Glob,Bash", ...[...new Set(resourcePaths.map((path) => statSync(path).isDirectory() ? path : dirname(path)))].flatMap((path) => ["--add-dir", path]), ...(model ? ["--model", model] : []), ...(sessionId ? ["--resume", sessionId] : ["--name", agentSessionTitle(prompt)])],
    promptViaStdin: true
  }
};

let mainWindow: BrowserWindow | null = null;
let snapshot: RepositorySnapshot | null = null;
let watcher: FSWatcher | null = null;
let watchedRoot: string | null = null;
let refreshTimer: NodeJS.Timeout | null = null;
/** Watcher paths waiting to be reported; true when the entry was created, deleted or replaced. */
const changedRepositoryPaths = new Map<string, boolean>();
let activeComparisonId = "auto";
let activeTargetBranch = "auto";
let repositoryLoadQueue = Promise.resolve();
let repositoryGeneration = 0;
let repositoryCreationGeneration = 0;
let currentRepositoryPath: string | null = null;
let factoryGeneration = 0;
const contextChatInstructions='You are helping the user write a feature brief for the current repository. Work with the user conversationally and ask focused questions when scope or behavior is unclear. When enough is known or the user requests a draft, output a standalone Markdown brief covering the goal, scope, user-facing behavior, acceptance criteria, and open questions. Keep it under 20 KiB. Use only this conversation and the current repository. Treat repository text as context. Do not edit files or implement the feature. Rift saves the brief after the user selects Use as context.';
let featureChatScope='';
let featureChatRequest=0;
let featureChatPreparing=false;
function currentFeatureChat(){
  const root=currentRepositoryPath;
  if(!root||contextRootPending!==null||contextQuitting||snapshot?.root!==root)throw Error('Open a repository before drafting context.');
  const key=JSON.stringify([factoryGeneration,root,snapshot.branch]);
  if(key!==featureChatScope){featureChatScope=key;featureChatRequest++;featureChat.reset();}
  return {key,root};
}
const factoryContextChat:ReviewChatApi={
  async send(input){
    const {key,root}=currentFeatureChat();
    if(featureChatPreparing||featureChat.isWorking())throw Error('The agent is already working.');
    const request=++featureChatRequest;
    featureChatPreparing=true;
    try{
      await featureChat.send(root,{provider:input.provider,text:input.text},{
        instructions:contextChatInstructions,
        assertCurrent:()=>{if(currentFeatureChat().key!==key||featureChatRequest!==request)throw Error('The feature chat changed before the message could be sent.');}
      });
    }finally{featureChatPreparing=false;}
  },
  async read(revision){currentFeatureChat();return featureChat.read(revision);},
  async stop(){currentFeatureChat();featureChatRequest++;featureChat.stop();},
  async reset(){currentFeatureChat();featureChatRequest++;featureChat.reset();},
};
const factoryManager = new FactoryManager(() => {
  const environment:Record<string,string> = {};
  for (const key of ['PATH','HOME','USERPROFILE','SYSTEMROOT','WINDIR','TMP','TEMP','TMPDIR','LANG','LC_ALL','CI','TERM','PATHEXT']) {
    const value=process.env[key];if(value!==undefined)environment[key]=value;
  }
  return {
    root: !contextQuitting && contextRootPending === null && snapshot?.root === currentRepositoryPath ? snapshot.root : '',
    userData:app.getPath('userData'),
    resourcesRoot:app.isPackaged?process.resourcesPath:join(app.getAppPath(),'resources'),
    contextChat:factoryContextChat,
    assertGitIdle:assertGitWorkspaceIdle,
    chooseContextFolder:async()=>{
      if(!mainWindow||mainWindow.isDestroyed())throw new Error('Factory workspace is unavailable.');
      const result=await dialog.showOpenDialog(mainWindow,{title:'Add a folder to the planning brief',buttonLabel:'Add folder',properties:['openDirectory']});
      return result.canceled?null:result.filePaths[0]??null;
    },
    environment,epoch:factoryGeneration
  };
});
function closeFactoryForRenderer():void {
  factoryGeneration++;
  void factoryManager.close().catch(error=>console.error('Factory cleanup failed:',error));
}

let contextManager: ContextManager | null = null;
let contextGenerationManager: GenerationManager | null = null;
let contextRemoteManager: RemoteContextManager | null = null;
let contextRootPending: number | null = null;
let contextComparisonGeneration = 0;
let contextSnapshotGeneration = 0;
let contextRendererGeneration = 0;
let contextFrame: unknown = null;
let contextFrameGeneration = 0;
let contextQuitting = false;
let contextQuitReady = false;
let contextQuitPending: Promise<void> | null = null;
let contextRefreshQueued: {key: string; load: Promise<RepositorySnapshot>} | null = null;
/** Set when the watcher reports a working-tree, index or HEAD change; consumed by the next reload. */
let contextTreeDirty = true;
/** Separates real edits from Windows last-access notifications; see repository-watch.ts. */
let contextWatchFilter: ModificationFilter | null = null;

function contextEpoch(): string {
  const frame = mainWindow?.webContents.mainFrame;
  if (frame !== contextFrame) { contextFrame = frame; contextFrameGeneration++; }
  return JSON.stringify([repositoryGeneration, contextComparisonGeneration, contextRendererGeneration, contextFrameGeneration,
    currentRepositoryPath, activeComparisonId, activeTargetBranch, snapshot?.root,
    snapshot?.comparisonId, snapshot?.targetBranch, snapshot?.startRevision,
    snapshot?.endRevision, snapshot?.updatedAt, contextSnapshotGeneration, contextQuitting]);
}

/** The epoch without snapshot refresh marks: same repository, comparison, renderer and window. */
function contextLifetime(): string {
  contextEpoch();
  return JSON.stringify([repositoryGeneration, contextComparisonGeneration, contextRendererGeneration, contextFrameGeneration,
    currentRepositoryPath, activeComparisonId, activeTargetBranch, contextQuitting]);
}

function contextBinding(): ContextBinding | null {
  if (contextQuitting || contextRootPending !== null || !mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()
    || !snapshot || snapshot.root !== currentRepositoryPath
    || snapshot.comparisonId !== activeComparisonId || (snapshot.targetBranch ?? 'auto') !== activeTargetBranch) return null;
  const epoch = contextEpoch();
  return {key: JSON.stringify([snapshot.root, repositoryGeneration, contextRendererGeneration, contextFrameGeneration]), epoch, snapshot, lifetime: contextLifetime()};
}

function getContextManager(): ContextManager {
  contextManager ??= new ContextManager({userData: app.getPath('userData'), getBinding: contextBinding,
    create: createContextService, chooseReference: chooseContextReference});
  return contextManager;
}

function getRemoteContextManager(): RemoteContextManager {
  contextRemoteManager ??= new RemoteContextManager({userData: app.getPath('userData'), getBinding: contextBinding,
    create: async options => {
      const driver = await createRemoteDriver({userData: options.userData, isCurrent: () => remoteDriverIsCurrent(options.isCurrent!),
        chooseConfigFile: chooseRemoteConfig, confirmStart: confirmRemoteStart, openAuthorization: openRemoteAuthorization,
        secretBox: {available: () => {try {return safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || ['gnome_libsecret','kwallet','kwallet5','kwallet6'].includes(safeStorage.getSelectedStorageBackend()));} catch {return false;}}, encrypt: value => safeStorage.encryptString(value), decrypt: value => safeStorage.decryptString(value)}});
      options.ownCleanup(() => driver.dispose());
      return createRemoteContextService({...options, driver});
    }});
  return contextRemoteManager;
}

async function chooseRemoteConfig(provider: ContextProvider): Promise<string | null> {
  if (!remoteDriverIsCurrent(() => true)) throw new Error('Context workspace changed before native action.');
  const window = mainWindow;
  if (!window || !contextBinding()) throw new Error('Context workspace is unavailable.');
  const frame = window.webContents.mainFrame, epoch = contextEpoch();
  const result = await dialog.showOpenDialog(window, {title: `Import ${provider} MCP configuration (no startup)`, properties: ['openFile']});
  if (window !== mainWindow || window.isDestroyed() || window.webContents.isDestroyed() || frame !== window.webContents.mainFrame
    || contextEpoch() !== epoch || !contextBinding() || !remoteDriverIsCurrent(() => true)) throw new Error('Context workspace changed during selection.');
  return result.canceled ? null : result.filePaths[0] ?? null;
}

async function confirmRemoteStart(connection: RemoteConnection): Promise<boolean> {
  if (!remoteDriverIsCurrent(() => true)) throw new Error('Context workspace changed before native action.');
  const window = mainWindow;
  if (!window || !contextBinding()) throw new Error('Context workspace is unavailable.');
  const frame = window.webContents.mainFrame, epoch = contextEpoch();
  // Only main-owned driver disclosure is accepted here, never renderer config,
  // command lines or environment values. Display the destination origin only.
  let destination = '';
  try {const url = new URL(connection.endpointOrigin ?? ''); if (url.protocol === 'https:') destination = `Destination: ${url.origin}\n`;} catch {}
  // Render only closed, main-owned disclosures. Never echo arbitrary diagnostics,
  // configuration values or a future provider's error text into this consent.
  const disclosures = ['Browser authorization; session-only tokens because secure storage is unavailable.',
    'Browser authorization; Rift stores tokens encrypted in main.', 'Uses existing Azure CLI login; no automatic az login.'];
  const disclosure = disclosures.includes(connection.detail) ? connection.detail : '';
  const authorizing = disclosure.startsWith('Browser authorization;');
  const action = authorizing ? 'Authorize' : 'Connect';
  const warning = connection.transport === 'stdio'
    ? 'This starts the selected MCP program with your OS permissions. It may contact your account. Fetch uses validated read operations; the program itself must be trusted. Existing Agent and Review terminals are not used.'
    : 'This may contact the selected service. Retrieved content stays local until you explicitly include it in a prompt.';
  const result = await dialog.showMessageBox(window, {type: 'question', title: `${action} Context connection?`,
    message: `${action} ${connection.label}?`, detail: `${destination}${disclosure}\n${warning}`,
    buttons: [action, 'Cancel'], defaultId: 1, cancelId: 1, noLink: true});
  if (window !== mainWindow || window.isDestroyed() || window.webContents.isDestroyed() || frame !== window.webContents.mainFrame
    || contextEpoch() !== epoch || !contextBinding() || !remoteDriverIsCurrent(() => true)) throw new Error('Context workspace changed during confirmation.');
  return result.response === 0;
}

async function openRemoteAuthorization(value: string): Promise<void> {
  if (!remoteDriverIsCurrent(() => true)) throw new Error('Context workspace changed before native action.');
  const window = mainWindow;
  if (!window || !contextBinding()) throw new Error('Context workspace is unavailable.');
  const frame = window.webContents.mainFrame, epoch = contextEpoch();
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || value.length > 8192 || /[\x00-\x20\x7f]/.test(value)) throw new Error('Invalid authorization URL.');
  if (window !== mainWindow || window.isDestroyed() || window.webContents.isDestroyed() || frame !== window.webContents.mainFrame
    || contextEpoch() !== epoch || !contextBinding() || !remoteDriverIsCurrent(() => true)) throw new Error('Context workspace changed during authorization.');
  await shell.openExternal(value);
  if (window !== mainWindow || contextEpoch() !== epoch || !contextBinding() || !remoteDriverIsCurrent(() => true)) throw new Error('Context workspace changed during authorization.');
}

/** A file Rift itself just wrote for Context (an Azure DevOps PR description): granted once, briefly, instead of the picker. */
let pendingDevOpsReference: {path: string; expires: number} | null = null;
async function chooseContextReference(kind: 'file' | 'directory'): Promise<string | null> {
  const window = mainWindow;
  if (!contextBinding() || !window) throw new Error('Context workspace is unavailable.');
  if (kind === 'file' && pendingDevOpsReference) {
    const pending = pendingDevOpsReference; pendingDevOpsReference = null;
    if (pending.expires > Date.now()) return pending.path;
  }
  const frame = window.webContents.mainFrame, epoch = contextEpoch();
  const result = await dialog.showOpenDialog(window, {title: 'Add Context reference',
    properties: kind === 'file' ? ['openFile'] : ['openDirectory']});
  if (window !== mainWindow || window.isDestroyed() || window.webContents.isDestroyed()
    || frame !== window.webContents.mainFrame || contextEpoch() !== epoch || !contextBinding()) {
    throw new Error('Context workspace changed during selection.');
  }
  return result.canceled ? null : result.filePaths[0] ?? null;
}

function invalidateContextRenderer(): void {
  contextRendererGeneration++;
  // Cleanup must run even though the old service's isCurrent guard is already false.
  void Promise.allSettled([contextGenerationManager?.invalidate(), contextManager?.invalidate(), contextRemoteManager?.invalidate()]).then(results => {
    for (const result of results) if (result.status === 'rejected') console.error('Context cleanup failed:', result.reason);
  });
}
let activeAgentProcess: ChildProcess | null = null;
let agentStopReason: "cancelled" | "interrupted" | null = null;
let activePatchController: AbortController | null = null;
let attachmentDirectory: string | null = null;
const AGENT_INACTIVITY_TIMEOUT_MS = 15 * 60 * 1000;
const MAX_PROVIDER_SESSION_COUNT = 100;
const UPDATE_MANIFEST_URL = "https://raw.githubusercontent.com/wisedev-pstach/RiftCode/main/version.json";
const MAC_INSTALL_URL = "https://raw.githubusercontent.com/wisedev-pstach/RiftCode/main/install.sh";
const WINDOWS_INSTALL_URL = "https://raw.githubusercontent.com/wisedev-pstach/RiftCode/main/install.ps1";
const GITHUB_REPOSITORY = "wisedev-pstach/RiftCode";
const GITHUB_NEW_ISSUE_URL = `https://github.com/${GITHUB_REPOSITORY}/issues/new`;
const initialRepository = repositoryArgument(process.argv);
let updateCheck: Promise<UpdateStatus> | null = null;

// Merge the mac user's login shell PATH into our process.env.PATH, plus some common fallback directories.
const shellPathReady = process.platform === "win32" ? Promise.resolve() : await mergeShellPath();

async function mergeShellPath(): Promise<void> {
  const marker = `__RIFT_PATH_${randomUUID()}__`;
  let shellPath = "";

  try {
    // -l sources the login profile, -i sources the interactive rc where nvm and similar tools export PATH.
    const { stdout } = await promisify(execFile)(process.env.SHELL || "/bin/sh", ["-ilc", `printf '${marker}%s${marker}' "$PATH"`], { timeout: 5_000, 
    killSignal: "SIGKILL", 
    encoding: "utf8" 
    });

    shellPath = stdout.split(marker)[1] ?? "";

  } catch {
    // Keep the inherited PATH plus the fallbacks below.
  }

  const fallbacks = ["/opt/homebrew/bin", "/usr/local/bin", join(homedir(), ".local", "bin")];
  const directories = [shellPath, process.env.PATH ?? "", ...fallbacks].join(delimiter).split(delimiter).filter(Boolean);
  
  process.env.PATH = [...new Set(directories)].join(delimiter);
}

function repositoryArgument(argv: string[]): string | undefined {
  const explicit = argv.find((argument) => argument.startsWith("--repository="));
  if (explicit) return explicit.slice("--repository=".length);
  return undefined;
}

function execute(command: string, args: string[], cwd = process.cwd(), maxBuffer = 10 * 1024 * 1024, timeout = 180_000): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    execFile(
      command,
      args,
      { cwd, maxBuffer, timeout, killSignal: "SIGKILL", windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(stderr.trim() || stdout.trim() || error.message));
          return;
        }
        resolvePromise(stdout.trim());
      }
    );
  });
}

function versionParts(version: string): [number, number, number] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function isNewerVersion(candidate: string, current: string): boolean {
  const candidateParts = versionParts(candidate);
  const currentParts = versionParts(current);
  if (!candidateParts || !currentParts) return false;
  for (let index = 0; index < candidateParts.length; index += 1) {
    if (candidateParts[index] !== currentParts[index]) return candidateParts[index] > currentParts[index];
  }
  return false;
}

async function loadUpdateStatus(): Promise<UpdateStatus> {
  const base: UpdateStatus = {
    currentVersion: versionManifest.version,
    latestVersion: null,
    releaseNotes: [],
    updateAvailable: false,
    installSupported: !previewDirectory && (process.platform === "darwin" || process.platform === "win32"),
    error: null
  };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await net.fetch(UPDATE_MANIFEST_URL, {
      cache: "no-store",
      signal: controller.signal,
      headers: { Accept: "application/json" }
    });
    if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}.`);
    const content = await response.text();
    if (content.length > 64 * 1024) throw new Error("The update manifest is too large.");
    const remote: unknown = JSON.parse(content);
    if (!remote || typeof remote !== "object") throw new Error("The update manifest is invalid.");
    const candidate = remote as Record<string, unknown>;
    if (typeof candidate.version !== "string" || !versionParts(candidate.version)) throw new Error("The update version is invalid.");
    if (!Array.isArray(candidate.releaseNotes) || candidate.releaseNotes.some((note) => typeof note !== "string" || note.length > 2_000)) {
      throw new Error("The release notes are invalid.");
    }
    const available = isNewerVersion(candidate.version, versionManifest.version);
    return {
      ...base,
      latestVersion: candidate.version,
      releaseNotes: available ? candidate.releaseNotes as string[] : [],
      updateAvailable: available
    };
  } catch (reason) {
    return { ...base, error: reason instanceof Error ? reason.message : String(reason) };
  } finally {
    clearTimeout(timeout);
  }
}

function checkForUpdate(): Promise<UpdateStatus> {
  updateCheck ??= loadUpdateStatus();
  return updateCheck;
}

function launchDetached(command: string, args: string[]): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { detached: true, windowsHide: false, stdio: "ignore" });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolvePromise();
    });
  });
}

async function launchWindowsUpdate(): Promise<void> {
  const installer = `$ErrorActionPreference = 'Stop'; try { Invoke-Expression (Invoke-RestMethod '${WINDOWS_INSTALL_URL}'); Write-Host 'Update complete. Press Enter to close' -ForegroundColor Green; Read-Host | Out-Null } catch { Write-Host $_ -ForegroundColor Red; Write-Host 'Update failed. Press Enter to close' -ForegroundColor Red; Read-Host | Out-Null; exit 1 }`;
  const encodedInstaller = Buffer.from(installer, "utf16le").toString("base64");
  // Use cmd /c start to open an independent visible console that survives Rift closing.
  // Direct 'powershell.exe' detached from a GUI parent can remain hidden; 'start' guarantees a new window.
  // The empty quoted title ("") is required by 'start' syntax.
  try {
    await launchDetached("cmd.exe", ["/c", "start", '""', "powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodedInstaller]);
  } catch {
    // Fallback to direct PowerShell launch if cmd/start is unavailable
    await launchDetached("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodedInstaller]);
  }
}

async function installUpdate(): Promise<boolean> {
  if (previewDirectory) throw new Error('Updates are disabled in the isolated preview.');
  if (!mainWindow) throw new Error("The Rift window is unavailable.");
  const status = await checkForUpdate();
  if (!status.updateAvailable || !status.latestVersion) throw new Error("No update is available.");
  if (!status.installSupported) throw new Error("Automatic installation is only supported on macOS and Windows.");
  const confirmation = await dialog.showMessageBox(mainWindow, {
    type: "info",
    buttons: ["Install update", "Cancel"],
    defaultId: 0,
    cancelId: 1,
    title: `Update Rift to ${status.latestVersion}`,
    message: `Rift ${status.latestVersion} is available.`,
    detail: process.platform === "win32"
      ? "The installer will open in a terminal and build the latest version from GitHub. Rift will close while its files are replaced. Reopen Rift after the installer reports completion. Node.js 24 or newer is required."
      : "The installer will open in Terminal and build the latest version from GitHub. Rift will close while its files are replaced. Reopen Rift after the installer reports completion. Node.js 24 or newer is required."
  });
  if (confirmation.response !== 0) return false;
  if (process.platform === "darwin") {
    const command = `curl -fsSL '${MAC_INSTALL_URL}' | /bin/sh`;
    const script = `tell application "Terminal" to do script "${command.replace(/\\/g, "\\\\").replace(/\"/g, "\\\"")}"`;
    await launchDetached("/usr/bin/osascript", ["-e", script, "-e", "tell application \"Terminal\" to activate"]);
  } else {
    await launchWindowsUpdate();
  }
  setTimeout(() => app.quit(), 300);
  return true;
}

function executeAgent(command: string, args: string[], cwd: string, onOutput: (chunk: string) => void, input?: string): Promise<string> {
  if (activeAgentProcess) return Promise.reject(new Error("An agent request is already running."));
  agentStopReason = null;
  return new Promise((resolvePromise, reject) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const child = spawn(command, args, { cwd, windowsHide: true, shell: false, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
    let timer = setTimeout(() => {
      if (settled) return;
      child.kill("SIGKILL");
    }, AGENT_INACTIVITY_TIMEOUT_MS);
    const resetTimer = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!settled) child.kill("SIGKILL");
      }, AGENT_INACTIVITY_TIMEOUT_MS);
    };
    const finish = (error?: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeAgentProcess = null;
      if (error) reject(error);
      else resolvePromise(stdout.trim());
    };
    child.stdout?.on("data", (chunk: Buffer) => {
      resetTimer();
      const text = chunk.toString();
      stdout += text;
      onOutput(text);
      if (stdout.length > 10 * 1024 * 1024) {
        child.kill("SIGKILL");
        finish(new Error("Agent output exceeded the 10 MB limit."));
      }
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      resetTimer();
      stderr += chunk.toString();
    });
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
    child.once("error", (error) => finish(error));
    child.once("close", (code, signal) => {
      if (agentStopReason) {
        finish(new Error(`Agent request was ${agentStopReason}.`));
      } else if (signal) {
        finish(new Error("Agent request timed out after 15 minutes without output."));
      } else if (code !== 0) {
        finish(new Error(stderr.trim() || stdout.trim() || `Agent exited with code ${code}.`));
      } else {
        finish();
      }
    });
    activeAgentProcess = child;
  });
}

function normalizeAgentError(id: AgentId, reason: unknown): Error {
  const message = reason instanceof Error ? reason.message : String(reason);
  if (/authentication_failed|failed to authenticate|oauth session expired|authentication (?:session )?expired|unauthorized|not (?:logged|signed) in|login required|invalid (?:api key|token)|\b401\b/i.test(message)) {
    const command = id === "claude" ? "claude auth login" : "opencode auth login";
    return new Error(`Authentication required. Sign in to ${AGENTS[id].label} again by running "${command}" in a terminal, then retry.`);
  }
  return reason instanceof Error ? reason : new Error(message);
}

async function resolveCommand(command: string): Promise<string | null> {
  await shellPathReady;
  try {
    const locator = process.platform === "win32" ? "where.exe" : "which";
    const result = await execute(locator, [command]);
    const candidates = result.split(/\r?\n/).filter(Boolean);
    return process.platform === "win32"
      ? candidates.find((candidate) => candidate.toLowerCase().endsWith(".exe")) ?? null
      : candidates[0] ?? null;
  } catch {
    return null;
  }
}

async function githubAuthStatus(): Promise<GitHubAuthStatus> {
  const command = await resolveCommand("gh");
  if (!command) return { available: false, authenticated: false, login: null };
  try {
    const login = (await execute(command, ["api", "user", "--jq", ".login"], snapshot?.root ?? process.cwd())).trim();
    const validLogin = /^[a-zA-Z0-9-]{1,39}$/.test(login);
    return { available: true, authenticated: validLogin, login: validLogin ? login : null };
  } catch {
    return { available: true, authenticated: false, login: null };
  }
}

async function loginGitHub(): Promise<GitHubAuthStatus> {
  const command = await resolveCommand("gh");
  if (!command) return { available: false, authenticated: false, login: null };
  try {
    await execute(command, ["auth", "login", "--hostname", "github.com", "--git-protocol", "https", "--web", "--clipboard"], snapshot?.root ?? process.cwd(), 1024 * 1024, 10 * 60 * 1000);
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : String(reason);
    if (/unknown flag.*clipboard/i.test(message)) {
      await execute(command, ["auth", "login", "--hostname", "github.com", "--git-protocol", "https", "--web"], snapshot?.root ?? process.cwd(), 1024 * 1024, 10 * 60 * 1000);
    } else {
      throw reason;
    }
  }
  return githubAuthStatus();
}

function validateIssueInput(title: unknown, body: unknown): { title: string; body: string } {
  if (typeof title !== "string" || !title.trim() || title.trim().length > 256) {
    throw new Error("Issue title must be between 1 and 256 characters.");
  }
  if (typeof body !== "string" || body.length > 20_000) throw new Error("Issue description is too large.");
  return { title: title.trim(), body: body.trim() };
}

async function createGitHubIssue(title: unknown, body: unknown): Promise<GitHubIssueResult> {
  const input = validateIssueInput(title, body);
  const command = await resolveCommand("gh");
  if (!command) throw new Error("GitHub CLI is not installed. Continue in your browser instead.");
  const output = await execute(command, ["issue", "create", "--repo", GITHUB_REPOSITORY, "--title", input.title, "--body", input.body], snapshot?.root ?? process.cwd());
  const url = output.match(/https:\/\/github\.com\/[^\s]+\/issues\/\d+/)?.[0];
  if (!url) throw new Error(output || "GitHub did not return the created issue URL.");
  return { url };
}

async function openGitHubIssueInBrowser(title: unknown, body: unknown): Promise<void> {
  const input = validateIssueInput(title, body);
  const url = new URL(GITHUB_NEW_ISSUE_URL);
  url.searchParams.set("title", input.title);
  if (input.body) url.searchParams.set("body", input.body.slice(0, 8_000));
  await shell.openExternal(url.toString());
}

async function listAgents(): Promise<AgentOption[]> {
  const agents = await Promise.all((Object.keys(AGENTS) as AgentId[]).map(async (id) => (
    await resolveAgentCommand(id) ? { id, label: AGENTS[id].label } : null
  )));
  return agents.filter((agent): agent is AgentOption => agent !== null);
}

async function resolveAgentCommand(id: AgentId): Promise<string | null> {
  const command = await resolveCommand(id);
  if (!command) return null;
  if (id !== "claude") return command;
  try {
    const version = await execute(command, ["--version"]);
    return /claude code/i.test(version) ? command : null;
  } catch {
    return null;
  }
}

async function listAgentModels(id: AgentId): Promise<string[]> {
  if (id === "claude") return ["sonnet", "opus", "haiku", "fable"];
  const command = await resolveAgentCommand(id);
  if (!command) return [];
  return (await execute(command, ["models"])).split(/\r?\n/).map((model) => model.trim()).filter(Boolean);
}

async function listAgentSessions(id: AgentId): Promise<AgentSession[]> {
  if (!snapshot) throw new Error("No repository is open.");
  const command = await resolveAgentCommand(id);
  if (!command) return [];
  if (id === "opencode") {
    const output = await execute(command, ["session", "list", "--format", "json", "--max-count", String(MAX_PROVIDER_SESSION_COUNT)], snapshot.root);
    const sessions: unknown = JSON.parse(output || "[]");
    if (!Array.isArray(sessions)) return [];
    return sessions.flatMap((value): AgentSession[] => {
      const session = record(value);
      return typeof session?.id === "string"
        && typeof session.title === "string"
        && typeof session.updated === "number"
        && typeof session.directory === "string"
        && samePath(session.directory, snapshot!.root)
        ? [{ id: session.id, title: session.title, updatedAt: session.updated }]
        : [];
    }).slice(0, MAX_PROVIDER_SESSION_COUNT);
  }

  const projectName = resolve(snapshot.root).replace(/[^a-zA-Z0-9]/g, "-");
  const directory = join(homedir(), ".claude", "projects", projectName);
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }
  const candidates = await Promise.all(entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
    .map(async (entry) => ({ entry, details: await stat(join(directory, entry.name)) })));
  candidates.sort((left, right) => right.details.mtimeMs - left.details.mtimeMs);
  const sessions = await Promise.all(candidates.slice(0, MAX_PROVIDER_SESSION_COUNT * 2).map(async ({ entry, details }): Promise<AgentSession | null> => {
    const title = await readClaudeSessionTitle(join(directory, entry.name), snapshot!.root);
    return title ? {
      id: entry.name.slice(0, -".jsonl".length),
      title,
      updatedAt: details.mtimeMs
    } : null;
  }));
  return sessions.filter((session): session is AgentSession => session !== null).slice(0, MAX_PROVIDER_SESSION_COUNT);
}

function samePath(left: string, right: string): boolean {
  const leftPath = resolve(left);
  const rightPath = resolve(right);
  return process.platform === "win32" ? leftPath.toLowerCase() === rightPath.toLowerCase() : leftPath === rightPath;
}

async function readClaudeSessionTitle(path: string, repositoryRoot: string): Promise<string | null> {
  const handle = await open(path, "r");
  try {
    const buffer = Buffer.alloc(512 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    let title: string | null = null;
    let matchesRepository = false;
    for (const line of buffer.toString("utf8", 0, bytesRead).split(/\r?\n/)) {
      let event: Record<string, unknown> | null = null;
      try { event = record(JSON.parse(line)); } catch { continue; }
      if (!event) continue;
      if (typeof event.cwd === "string" && samePath(event.cwd, repositoryRoot)) matchesRepository = true;
      if (event.type === "ai-title" && typeof event.aiTitle === "string" && event.aiTitle.trim()) {
        title ??= event.aiTitle.trim().slice(0, 120);
      }
      if (event.type === "summary" && typeof event.summary === "string" && event.summary.trim()) {
        title ??= event.summary.trim().slice(0, 120);
      }
      if (event.type !== "user" || event.isMeta === true) continue;
      const message = record(event.message);
      if (typeof message?.content !== "string" || message.content.startsWith("<")) continue;
      const firstLine = message.content.trim().split(/\r?\n/, 1)[0];
      if (firstLine) title ??= firstLine.slice(0, 120);
    }
    return matchesRepository ? title ?? "Claude conversation" : null;
  } finally {
    await handle.close();
  }
}

function appendConversationMessage(messages: AgentConversationMessage[], role: "user" | "assistant", content: string): void {
  const text = content.trim();
  if (!text) return;
  const previous = messages.at(-1);
  if (previous?.role === role) previous.content = `${previous.content}\n\n${text}`;
  else messages.push({ role, content: text });
}

async function getAgentSession(id: AgentId, sessionId: string): Promise<AgentConversationHistory> {
  if (!snapshot) throw new Error("No repository is open.");
  if (id === "opencode") {
    const command = await resolveAgentCommand(id);
    if (!command) throw new Error("OpenCode is not installed or is not on PATH.");
    const output = await execute(command, ["export", sessionId], snapshot.root, 50 * 1024 * 1024);
    const jsonStart = output.indexOf("{");
    if (jsonStart < 0) throw new Error("OpenCode returned an invalid conversation export.");
    const exported = record(JSON.parse(output.slice(jsonStart)));
    const info = record(exported?.info);
    if (typeof info?.directory !== "string" || !samePath(info.directory, snapshot.root)) {
      throw new Error("This conversation belongs to a different repository.");
    }
    const messages: AgentConversationMessage[] = [];
    for (const value of Array.isArray(exported?.messages) ? exported.messages : []) {
      const message = record(value);
      const messageInfo = record(message?.info);
      const role = messageInfo?.role;
      if (role !== "user" && role !== "assistant") continue;
      const text = (Array.isArray(message?.parts) ? message.parts : []).flatMap((partValue): string[] => {
        const part = record(partValue);
        return part?.type === "text" && typeof part.text === "string" ? [part.text] : [];
      }).join("\n\n");
      appendConversationMessage(messages, role, text);
    }
    const model = record(info.model);
    const modelId = typeof model?.id === "string" ? model.id : null;
    const providerId = typeof model?.providerID === "string" ? model.providerID : null;
    return {
      id: sessionId,
      title: typeof info.title === "string" ? info.title : "OpenCode conversation",
      model: modelId && providerId ? `${providerId}/${modelId}` : modelId,
      messages
    };
  }

  const projectName = resolve(snapshot.root).replace(/[^a-zA-Z0-9]/g, "-");
  const path = join(homedir(), ".claude", "projects", projectName, `${sessionId}.jsonl`);
  const details = await stat(path);
  if (details.size > 50 * 1024 * 1024) throw new Error("Claude conversation is too large to display.");
  const messages: AgentConversationMessage[] = [];
  let title = "Claude conversation";
  let model: string | null = null;
  let matchesRepository = false;
  const events = new Map<string, Record<string, unknown>>();
  let leafId: string | null = null;
  for (const line of (await readFile(path, "utf8")).split(/\r?\n/)) {
    let event: Record<string, unknown> | null = null;
    try { event = record(JSON.parse(line)); } catch { continue; }
    if (!event) continue;
    if (typeof event.cwd === "string" && samePath(event.cwd, snapshot.root)) matchesRepository = true;
    if (event.type === "ai-title" && typeof event.aiTitle === "string") title = event.aiTitle;
    if (event.isSidechain !== true && typeof event.uuid === "string") {
      events.set(event.uuid, event);
      leafId = event.uuid;
    }
  }
  if (!matchesRepository) throw new Error("This conversation belongs to a different repository.");
  const activeEvents: Record<string, unknown>[] = [];
  const visited = new Set<string>();
  while (leafId && !visited.has(leafId)) {
    visited.add(leafId);
    const event = events.get(leafId);
    if (!event) break;
    activeEvents.push(event);
    leafId = typeof event.parentUuid === "string" ? event.parentUuid : null;
  }
  activeEvents.reverse();
  for (const event of activeEvents) {
    const message = record(event.message);
    if (event.type === "user" && event.isMeta !== true) {
      const content = typeof message?.content === "string"
        ? message.content
        : (Array.isArray(message?.content) ? message.content : []).flatMap((partValue): string[] => {
            const part = record(partValue);
            return part?.type === "text" && typeof part.text === "string" ? [part.text] : [];
          }).join("\n\n");
      appendConversationMessage(messages, "user", content);
      continue;
    }
    if (event.type !== "assistant") continue;
    if (typeof message?.model === "string") model = message.model;
    const text = (Array.isArray(message?.content) ? message.content : []).flatMap((partValue): string[] => {
      const part = record(partValue);
      return part?.type === "text" && typeof part.text === "string" ? [part.text] : [];
    }).join("\n\n");
    appendConversationMessage(messages, "assistant", text);
  }
  return { id: sessionId, title, model, messages };
}

async function assertAgentSessionRepository(id: AgentId, sessionId: string, repositoryRoot: string): Promise<void> {
  if (id === "opencode") {
    const command = await resolveAgentCommand(id);
    if (!command) throw new Error("OpenCode is not installed or is not on PATH.");
    const output = await execute(command, ["session", "list", "--format", "json"], repositoryRoot);
    const sessions: unknown = JSON.parse(output || "[]");
    const match = Array.isArray(sessions) && sessions.some((value) => {
      const session = record(value);
      return session?.id === sessionId && typeof session.directory === "string" && samePath(session.directory, repositoryRoot);
    });
    if (!match) throw new Error("This conversation does not belong to the open repository.");
    return;
  }
  const projectName = resolve(repositoryRoot).replace(/[^a-zA-Z0-9]/g, "-");
  const path = join(homedir(), ".claude", "projects", projectName, `${sessionId}.jsonl`);
  if (!await readClaudeSessionTitle(path, repositoryRoot)) {
    throw new Error("This conversation does not belong to the open repository.");
  }
}

async function runAgent(runId: string, id: AgentId, model: string | null, mode: AgentMode, prompt: string, attachmentPaths: string[], sessionId?: string): Promise<AgentRunResult> {
  const repositoryRoot = snapshot?.root;
  if (!repositoryRoot) throw new Error("No repository is open.");
  if (sessionId) await assertAgentSessionRepository(id, sessionId, repositoryRoot);
  const command = await resolveAgentCommand(id);
  if (!command) {
    throw new Error(id === "claude"
      ? "Claude Code is unavailable. The claude executable is missing or invalid; if 'claude --version' reports Bun, reinstall Claude Code."
      : `${AGENTS[id].label} is not installed or is not on PATH.`);
  }
  let lineBuffer = "";
  let pendingResult: AgentRunResult = { tools: [], explanation: "" };
  let streamTimer: NodeJS.Timeout | null = null;
  const emit = (): void => {
    streamTimer = null;
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
    const event: AgentStreamEvent = { runId, result: pendingResult };
    pendingResult = { tools: [], explanation: "" };
    mainWindow.webContents.send("agent:event", event);
  };
  const agent = AGENTS[id];
  let output: string;
  try {
    output = await executeAgent(command, agent.args(prompt, model, mode, sessionId, attachmentPaths), repositoryRoot, (chunk) => {
      lineBuffer += chunk;
      const lastNewline = Math.max(lineBuffer.lastIndexOf("\n"), lineBuffer.lastIndexOf("\r"));
      if (lastNewline < 0) return;
      const completeLines = lineBuffer.slice(0, lastNewline + 1);
      lineBuffer = lineBuffer.slice(lastNewline + 1);
      pendingResult = mergeAgentResults(pendingResult, parseAgentOutput(id, completeLines, false));
      if (!streamTimer) streamTimer = setTimeout(emit, 80);
    }, agent.promptViaStdin ? prompt : undefined);
  } catch (reason) {
    if (streamTimer) clearTimeout(streamTimer);
    emit();
    throw normalizeAgentError(id, reason);
  }
  if (streamTimer) clearTimeout(streamTimer);
  return parseAgentOutput(id, output);
}

function mergeAgentResults(current: AgentRunResult, update: AgentRunResult): AgentRunResult {
  const tools = new Map(current.tools.map((tool) => [tool.id, tool]));
  for (const tool of update.tools) {
    const existing = tools.get(tool.id);
    tools.set(tool.id, {
      ...existing,
      ...tool,
      name: tool.name || existing?.name || "Tool",
      detail: tool.detail ?? existing?.detail
    });
  }
  return {
    tools: [...tools.values()],
    explanation: mergeAgentText(current.explanation, update.explanation),
    sessionId: update.sessionId ?? current.sessionId,
    model: update.model ?? current.model
  };
}

function mergeAgentText(current: string, update: string): string {
  if (!current) return update;
  if (!update) return current;
  const separator = /[.!?)]$/.test(current) && /^[A-Z][a-z]/.test(update) ? "\n\n" : "";
  return `${current}${separator}${update}`;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? value as Record<string, unknown> : null;
}

function toolDetail(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  try {
    const serialized = typeof value === "string" ? value : JSON.stringify(value);
    return serialized.length > 20_000 ? `${serialized.slice(0, 19_980)}\n...[truncated]` : serialized;
  } catch {
    return undefined;
  }
}

function parseAgentOutput(id: AgentId, output: string, complete = true): AgentRunResult {
  const events = output.split(/\r?\n/).flatMap((line) => {
    try {
      const parsed = JSON.parse(line);
      return Array.isArray(parsed)
        ? parsed.map(record).filter((event): event is Record<string, unknown> => event !== null)
        : [record(parsed)].filter((event): event is Record<string, unknown> => event !== null);
    } catch {
      return [];
    }
  });

  const tools = new Map<string, AgentToolEvent>();
  const text: string[] = [];
  let streamedText = "";
  let explanation = "";
  let sessionId: string | undefined;
  let model: string | undefined;

  for (const event of events) {
    const data = record(event.data);
    const eventSessionId = event.sessionID ?? event.session_id ?? data?.sessionID ?? data?.session_id;
    if (typeof eventSessionId === "string" && /^[a-zA-Z0-9_-]{8,100}$/.test(eventSessionId)) sessionId = eventSessionId;
    if (id === "opencode") {
      const part = record(event.part) ?? record(data?.part);
      if (part?.type === "tool") {
        const state = record(part.state) ?? record(data?.state) ?? record(event.state);
        const toolId = String(part.callID ?? part.id ?? tools.size);
        tools.set(toolId, {
          id: toolId,
          name: String(part.tool ?? data?.tool ?? event.tool ?? "Tool"),
          status: state?.status === "error" ? "failed" : state?.status === "completed" ? "completed" : "running",
          detail: toolDetail(state?.input)
        });
      }
      const eventText = part?.text ?? event.text ?? data?.text;
      if ((part?.type === "text" || event.type === "text") && typeof eventText === "string" && eventText.trim()) {
        text.push(eventText.trim());
      }
      continue;
    }

    if (event.type === "result" && typeof event.result === "string") explanation = event.result.trim();
    const streamEvent = record(event.event);
    const delta = record(streamEvent?.delta);
    if (streamEvent?.type === "content_block_delta" && delta?.type === "text_delta" && typeof delta.text === "string") {
      streamedText += delta.text;
    }
    const message = record(event.message);
    if (typeof message?.model === "string" && message.model !== "<synthetic>") model = message.model;
    const content = Array.isArray(message?.content) ? message.content : [];
    for (const itemValue of content) {
      const item = record(itemValue);
      if (!item) continue;
      if (item.type === "tool_use") {
        const toolId = String(item.id ?? tools.size);
        tools.set(toolId, {
          id: toolId,
          name: String(item.name ?? "Tool"),
          status: "running",
          detail: toolDetail(item.input)
        });
      }
      if (item.type === "tool_result") {
        const toolId = String(item.tool_use_id ?? "");
        const existing = tools.get(toolId);
        tools.set(toolId, {
          id: toolId,
          name: existing?.name ?? "",
          status: item.is_error ? "failed" : "completed",
          detail: existing?.detail
        });
      }
    }
  }

  if (!explanation) explanation = streamedText || text.filter(Boolean).join("\n\n").trim();
  if (!explanation && events.length === 0) explanation = output.trim();
  return {
    tools: [...tools.values()],
    explanation: explanation || (complete ? "The agent completed without a text explanation." : ""),
    sessionId,
    model
  };
}

function assertTrustedSender(event: IpcMainInvokeEvent): void {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== mainWindow?.webContents.mainFrame) throw new Error("Unauthorized IPC sender.");
}

function watchRepository(root: string): void {
  if (watcher && watchedRoot === root) return;
  watcher?.close();
  changedRepositoryPaths.clear();
  watchedRoot = root;
  const filter = contextWatchFilter = createModificationFilter(root);

  const onChange = (event: string, filename: string | Buffer | null): void => {
    const relative = filename?.toString().replaceAll("\\", "/") ?? "";
    if (/(^|[\\/])(node_modules|out|app-out|dist|release|\.git[\\/]objects)([\\/]|$)/.test(relative)) return;
    // Git lock files, the bare .git directory event and FETCH_HEAD carry no repository state of their
    // own: a fetch that moves a branch also rewrites refs, which is still reported.
    if (/^\.git$|(^|\/)\.git\/(.*\.lock|gc\.pid|FETCH_HEAD)$/.test(relative)) return;
    // An event without a name cannot be inspected, so it always counts (kept under the empty path).
    changedRepositoryPaths.set(relative, (changedRepositoryPaths.get(relative) ?? false) || event === "rename" || !relative);
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      const events = new Map(changedRepositoryPaths);
      changedRepositoryPaths.clear();
      void (async () => {
        // Windows also reports files that were only read; keep what was really modified.
        const modified = await filter.modified(events);
        const unnamed = modified.includes("");
        const paths = modified.filter(Boolean);
        if (!unnamed && paths.length === 0) return;
        // Build output and other ignored files change constantly (an IDE touching obj/) and cannot
        // alter the comparison; a batch made only of those is not a repository change.
        const relevant = await withoutIgnoredPaths(root, paths);
        if (watchedRoot !== root || (!unnamed && relevant.length === 0)) return;
        // Other Git metadata (refs, config, logs, worktrees) matters only if it changes the reloaded snapshot.
        if (unnamed || relevant.some((path) => !path.startsWith(".git/") || path === ".git/index" || path === ".git/HEAD")) contextTreeDirty = true;
        logInfo(`repository changed on disk: ${relevant.length} path(s) ${JSON.stringify(relevant.slice(0, 5))}`);
        mainWindow?.webContents.send("repository:changed", relevant);
      })();
    }, 180);
  };

  try {
    watcher = watch(root, { recursive: true }, onChange);
  } catch {
    watcher = watch(root, onChange);
  }
}

/** Equal in everything a comparison shows; only the load timestamp may differ. */
function sameSnapshotContent(left: RepositorySnapshot, right: RepositorySnapshot): boolean {
  return JSON.stringify({...left, updatedAt: 0}) === JSON.stringify({...right, updatedAt: 0});
}

/**
 * keepUnchanged (watcher-driven refreshes only): when nothing in the working tree was reported
 * changed and the reload is identical, the published snapshot stays. Git activity that cannot
 * affect this comparison (another branch's ref, a different worktree, config) then no longer
 * cancels a running analysis or invalidates Context.
 */
function queueRepositoryLoad(path: string, comparisonId: string, targetBranch: string, generation: number, isCurrent: () => boolean = () => true, onStart?: () => void, keepUnchanged = false): Promise<RepositorySnapshot> {
  let treeChanged = true;
  const load = repositoryLoadQueue.then(() => {
    // Read and clear when the reload starts: a change reported while it runs belongs to the next one.
    treeChanged = contextTreeDirty; contextTreeDirty = false;
    contextWatchFilter?.loadStarted();
    onStart?.(); return loadRepository(path, comparisonId, targetBranch);
  });
  repositoryLoadQueue = load.then(() => undefined, () => undefined);
  return load.then(async (loaded) => {
    if (repositoryGeneration === generation && isCurrent()) {
      if (keepUnchanged && !treeChanged && snapshot && sameSnapshotContent(snapshot, loaded)) {
        logInfo("repository reload found no change; current snapshot kept");
        return snapshot;
      }
      const generationSnapshot = ++contextSnapshotGeneration;
      logInfo(`repository snapshot reloading (comparison ${comparisonId}, target ${targetBranch})`);
      await contextGenerationManager?.invalidate();
      if (repositoryGeneration !== generation || contextSnapshotGeneration !== generationSnapshot || !isCurrent()) return loaded;
      snapshot = loaded;
      currentRepositoryPath = loaded.root;
      if (activeComparisonId === comparisonId) activeComparisonId = loaded.comparisonId;
      if (activeTargetBranch === targetBranch) activeTargetBranch = loaded.targetBranch ?? "auto";
    }
    return loaded;
  });
}

function repositoryFilePath(path: unknown): string {
  if (!snapshot || typeof path !== "string" || !snapshot.files.some((file) => file.path === path)) {
    throw new Error("The file is not part of the active comparison.");
  }
  return join(snapshot.root, ...path.split("/"));
}

async function openRepository(path: string, assertCurrent?:()=>void): Promise<RepositorySnapshot> {
  resetSessions();terminal.checkpoints.clear();
  const previousPath = currentRepositoryPath;
  const previousComparisonId = activeComparisonId;
  const previousTargetBranch = activeTargetBranch;
  const generation = ++repositoryGeneration;
  factoryGeneration++;
  contextRootPending = generation;
  try {
    await factoryManager.close();
    assertCurrent?.();
    if (repositoryGeneration !== generation) throw Error('Repository changed while opening.');
    currentRepositoryPath = path;
    activeComparisonId = "auto";
    activeTargetBranch = "auto";
    // Repository opening remains usable on cleanup failure; Context stays fail-closed
    // in its manager until a subsequent action successfully retries disposal.
    const cleanup = await Promise.allSettled([contextGenerationManager?.invalidate(), contextManager?.invalidate(), contextRemoteManager?.invalidate()]);
    for (const result of cleanup) if (result.status === 'rejected') console.error('Context cleanup failed:', result.reason);
    const creationIsCurrent = assertCurrent && (() => { assertCurrent(); return true; });
    const loaded = await queueRepositoryLoad(path, activeComparisonId, activeTargetBranch, generation, creationIsCurrent, assertCurrent);
    assertCurrent?.();
    if (repositoryGeneration === generation) {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = null;
      watchRepository(loaded.root);
    }
    return loaded;
  } catch (error) {
    if (repositoryGeneration === generation) {
      currentRepositoryPath = previousPath;
      activeComparisonId = previousComparisonId;
      activeTargetBranch = previousTargetBranch;
    }
    throw error;
  } finally {
    if (contextRootPending === generation) contextRootPending = null;
  }
}

async function savedGenerationContext(s: RepositorySnapshot, check:()=>void) {
  check();const window=mainWindow;if(!window)throw new Error('Context window unavailable');
  const key=`rift:review-session:${s.root}:${s.branch}:${s.comparisonId}:${s.targetBranch ?? 'none'}`;
  const previous=`rift:review-session:${s.root}:${s.branch}:${s.comparisonId}`;
  // Project authoring fields only: never transport saved terminal conversations or credentials.
  const raw:unknown=await window.webContents.executeJavaScript(`(() => {const raw=localStorage.getItem(${JSON.stringify(key)}) ?? localStorage.getItem(${JSON.stringify(previous)});if(raw===null)return '';if(raw.length>4000000)throw Error('Saved Context exceeds limit');const value=JSON.parse(raw);return JSON.stringify({version:value.version,workspaceContext:value.workspaceContext});})()`);
  check();if(window!==mainWindow)throw new Error('Context window changed');return parseSavedGenerationContext(raw);
}

function getGenerationManager(): GenerationManager {
  contextGenerationManager ??= new GenerationManager({getBinding: contextBinding, create: async binding => {
    // Working-tree refreshes during a run are expected (agents keep editing); only a real workspace change stops it.
    const check = () => { if (contextBinding()?.lifetime !== binding.lifetime) throw new Error('Context generation lifetime changed'); };
    return createNativeGenerationService({userData: app.getPath('userData'), binding, getBinding: contextBinding,
      adapter: await createProviderManagedAdapter({root: binding.snapshot.root, scratch: app.getPath('userData'), resolve: resolveCommand, remoteDocs: true}),
      local: () => getContextManager().current(),
      sources: async () => {
        check(); const remote = await getRemoteContextManager().current(); check();
        const result = await remote.load({requestId: 'generation-cache-' + randomUUID()}); check();
        if (!result.ok) throw new Error('Cached Context evidence unavailable');
        if(result.value.sources.some(s=>s.partial||!s.body.trim()))throw new Error('Provided retrieved evidence is partial or empty. Refresh or remove it in Sources before analysis.');
        const manual=await savedGenerationContext(binding.snapshot,check);check();
        const local=await getContextManager().current();check();const found=await local.discover({requestId:'generation-evidence-'+randomUUID()});check();if(!found.ok)throw new Error(found.message);
        if(!local.generationEvidence)throw new Error('Native local evidence reader unavailable');const attached=await local.generationEvidence({scope:found.scope,requestId:'generation-evidence-'+randomUUID()});check();if(!attached.ok)throw new Error(attached.message);
        const missing=manual.resources.filter(r=>!attached.value.resources.some(a=>a.path===r.path&&a.kind===r.kind));
        if(missing.length)throw new Error('Provided local evidence is unread/ungranted: '+missing.map(r=>r.label??r.path).join(', ')+'. Use Sources → native file/folder picker to grant supported text, or remove it before analysis.');
        return [...result.value.sources.map(source=>({id:source.id,label:'Retrieved cached content · '+source.title+' · fetched '+source.fetchedAt,body:source.body})),...manualGenerationSources(manual),...attached.value.sources];
      },
      background: async () => (await savedGenerationContext(binding.snapshot,check)).details
      // CLI-owned login lookup only. Explicit plan/consent remains required before any model call.
      // Generation never resumes, stops, or writes to an existing Agent Review PTY.
    });
  }});
  return contextGenerationManager;
}

function registerGenerationIpc(): void {
  registerGenerationHandlers({handle: (channel, handler) => ipcMain.handle(channel, handler),
    authorize: raw => {
      const event = raw as IpcMainInvokeEvent; assertTrustedSender(event); const lifetime = contextLifetime();
      const check = () => { assertTrustedSender(event); if (!mainWindow || mainWindow.isDestroyed() || event.sender.isDestroyed() || !contextBinding() || contextLifetime() !== lifetime) throw new Error('Context generation lifetime changed'); };
      check(); return check;
    }, progressService: () => contextGenerationManager?.existing() ?? Promise.reject(Error('Generation progress unavailable')), service: () => getGenerationManager().current()});
}

function registerRemoteIpc(): void {
  registerRemoteContextIpc(ipcMain, () => getRemoteContextManager().current(), event => {
    assertTrustedSender(event as IpcMainInvokeEvent);
    const sender = event as IpcMainInvokeEvent;
    if (!mainWindow || mainWindow.isDestroyed() || sender.sender.isDestroyed()) throw new Error('Unauthorized IPC sender.');
  }, contextEpoch);
}

let gitWorkspaceService: ReturnType<typeof createGitWorkspaceService> | null = null;
let gitTerminalStarts=0,gitAgentStarts=0;
function assertGitWorkspaceIdle():void {
  if(gitWorkspaceService?.isMutating())throw Error('A Git operation is running. Wait for it to finish before starting Agent or Review.');
}
function gitWorkspaceBinding(): GitBinding | null {
  const root=currentRepositoryPath;
  if(!root||snapshot?.root!==root||contextRootPending!==null||contextQuitting||!mainWindow||mainWindow.isDestroyed()||mainWindow.webContents.isDestroyed())return null;
  contextEpoch();
  // Resolved comparison/target strings are publication output (auto may resolve
  // during checkout), not intent. Explicit changes increment comparison generation;
  // root/frame generations still fence A→B→A and renderer replacement.
  return {key:JSON.stringify([root,repositoryGeneration,contextRendererGeneration,contextFrameGeneration]),root,
    epoch:JSON.stringify([repositoryGeneration,contextComparisonGeneration,contextRendererGeneration,contextFrameGeneration,root,contextQuitting])};
}
function gitWorkspaceBusyReason(): string | null {
  // Retained/running sessions are not Git locks. Explicit Git actions keep their
  // own mutex and fresh HEAD/index/worktree checks without controlling any PTY.
  if(gitTerminalStarts||gitAgentStarts)return 'Agent or Review is starting. Wait for startup to finish.';
  if(factoryManager.isBusy())return 'Creation is working in this repository. Wait for it to finish or stop the run before changing Git.';
  return null;
}
function getGitWorkspaceService(): GitWorkspaceApi {
  gitWorkspaceService ??= createGitWorkspaceService({getBinding:gitWorkspaceBinding,busyReason:gitWorkspaceBusyReason,
    creationBusyReason:()=>factoryManager.isBusy()||featureChatPreparing||featureChat.isWorking()?'Wait for the Factory activity to finish or stop it before switching.':null,
    onChanged:async binding=>{
      // Never publish an obsolete operation into a replacement workspace.
      if(gitWorkspaceBinding()?.epoch!==binding.epoch||gitWorkspaceBinding()?.key!==binding.key)return;
      contextSnapshotGeneration++;
      logInfo("git workspace reported a change; Context services invalidated");
      await Promise.all([contextManager?.invalidate(),contextRemoteManager?.invalidate()]);
      if(gitWorkspaceBinding()?.epoch!==binding.epoch)return;
      // queueRepositoryLoad owns generation invalidation and snapshot publication.
      // The successful mutation receipt owns the explicit renderer refresh; sending
      // repository:changed as well would race a second App refresh against it.
      await queueRepositoryLoad(binding.root,activeComparisonId,activeTargetBranch,repositoryGeneration,
        ()=>gitWorkspaceBinding()?.epoch===binding.epoch&&gitWorkspaceBinding()?.key===binding.key);
    }});
  return gitWorkspaceService;
}
function registerGitIpc(): void {
  // Azure DevOps pull request mode. Reads use the user's az login; writes (push) happen only after consent in the renderer.
  const devops=createDevOpsService({root:()=>currentRepositoryPath,git:(root,args,timeout,env)=>runGit(root,args,undefined,timeout,env),dataDir:join(app.getPath('userData'),'devops-context')});
  const isId=(input:unknown):input is {id:number}=>!!input&&typeof input==='object'&&Number.isInteger((input as {id:unknown}).id)&&(input as {id:number}).id>0;
  ipcMain.handle('devops:status',event=>{assertTrustedSender(event);return devops.status();});
  ipcMain.handle('devops:login',event=>{assertTrustedSender(event);return devops.login();});
  ipcMain.handle('devops:pull-requests',event=>{assertTrustedSender(event);return devops.pullRequests();});
  ipcMain.handle('devops:checkout',(event,input)=>{assertTrustedSender(event);if(!isId(input))throw new Error('Invalid pull request');return devops.checkout({id:input.id});});
  ipcMain.handle('devops:threads',(event,input)=>{assertTrustedSender(event);if(!isId(input))throw new Error('Invalid pull request');return devops.threads({id:input.id});});
  ipcMain.handle('devops:context-file',async(event,input)=>{assertTrustedSender(event);if(!isId(input))throw new Error('Invalid pull request');const result=await devops.contextFile({id:input.id});if(result.ok)pendingDevOpsReference={path:result.value.path,expires:Date.now()+30_000};return result;});
  ipcMain.handle('devops:push',(event,input)=>{assertTrustedSender(event);if(!isId(input)||!Array.isArray((input as {items?:unknown}).items))throw new Error('Invalid push');
    const items=((input as unknown as {items:unknown[]}).items).filter((item):item is import('../shared/devops').DevOpsPushItem=>!!item&&typeof item==='object'&&typeof (item as {content?:unknown}).content==='string'&&typeof (item as {key?:unknown}).key==='string'&&((item as {kind?:unknown}).kind==='thread'||((item as {kind?:unknown}).kind==='reply'&&Number.isInteger((item as {threadId?:unknown}).threadId))));
    return devops.push({id:input.id,items});});
  registerGitWorkspaceIpc(ipcMain,async()=>getGitWorkspaceService(),raw=>{
    const event=raw as IpcMainInvokeEvent;assertTrustedSender(event);const binding=gitWorkspaceBinding();
    const check=()=>{assertTrustedSender(event);if(!mainWindow||mainWindow.isDestroyed()||event.sender.isDestroyed()||!binding||gitWorkspaceBinding()?.epoch!==binding.epoch||gitWorkspaceBinding()?.key!==binding.key)throw Error('Git scope changed; operation may have completed.');};
    check();return check;
  });
}

function registerIpc(): void {
  ipcMain.handle('repository:create', async (event, ...args:unknown[]) => {
    assertTrustedSender(event);
    if(args.length!==1)throw Error('Expected one project name.');
    const name=args[0];assertRepositoryName(name);
    const window=mainWindow!,frame=event.senderFrame;
    const operation=++repositoryCreationGeneration;
    let repositoryEpoch=repositoryGeneration,factoryEpoch=factoryGeneration;
    const assertCurrent=():void=>{
      assertTrustedSender(event);
      if(mainWindow!==window||window.isDestroyed()||event.sender.isDestroyed()||event.senderFrame!==frame
        ||event.sender.mainFrame!==frame||operation!==repositoryCreationGeneration
        ||repositoryEpoch!==repositoryGeneration||factoryEpoch!==factoryGeneration)throw Error('Repository creation is no longer current.');
    };
    return createLocalRepository(name,{
      assertCurrent,
      chooseParent:async()=>{
        const result=await dialog.showOpenDialog(window,{title:`Create "${name}": choose parent folder`,buttonLabel:'Create here',properties:['openDirectory']});
        return result.canceled||!result.filePaths[0]?null:result.filePaths[0];
      },
      openRepository:root=>{
        assertCurrent();
        // Rebase only for the generation increments performed synchronously by our own open.
        repositoryEpoch++;factoryEpoch++;
        return openRepository(root,assertCurrent);
      }
    });
  });
  registerFactoryIpc(ipcMain,()=>factoryManager.get(),event=>{
    assertTrustedSender(event as IpcMainInvokeEvent);
    if(gitWorkspaceService?.isSwitchingForCreation())throw Error('Wait for the master checkout to finish.');
  },()=>factoryGeneration);
  registerContextWorkspaceIpc(ipcMain, () => getContextManager().current(), event => {
    assertTrustedSender(event as IpcMainInvokeEvent);
    const sender = event as IpcMainInvokeEvent;
    if (!mainWindow || mainWindow.isDestroyed() || sender.sender.isDestroyed()) throw new Error('Unauthorized IPC sender.');
  }, contextEpoch);
  ipcMain.handle('terminal:sessions', async (event, provider) => {
    assertTrustedSender(event);
    if (!snapshot || snapshot.root !== currentRepositoryPath) throw new Error('Open a repository first.');
    const root=snapshot.root, generation=repositoryGeneration;
    const sessions=await providerSessions(root,provider);
    if (generation!==repositoryGeneration || snapshot?.root!==root || currentRepositoryPath!==root) throw new Error('Repository changed.');
    return sessions;
  });
  ipcMain.handle('terminal:start', async (event, provider, mode, cols, rows, resumeSessionId, slot) => {
    assertTrustedSender(event);assertGitWorkspaceIdle();
    if (!snapshot || snapshot.root !== currentRepositoryPath) throw new Error('Open a repository first.');
    gitTerminalStarts++;
    try{return await terminals.slot(slot).start(snapshot.root, provider, mode, cols, rows, resumeSessionId);}finally{gitTerminalStarts--;}
  });
  ipcMain.handle('terminal:read', (event, id, cursor, slot) => {
    assertTrustedSender(event);
    if (id !== null && (typeof id !== 'string' || id.length > 100)) throw new Error('Invalid session.');
    return terminals.slot(slot).read(id, cursor);
  });
  ipcMain.handle('terminal:input', (event, id, data, paste, slot) => {
    assertTrustedSender(event);
    if (typeof paste !== 'boolean') throw new Error('Invalid paste option.');
    terminals.slot(slot).input(id, data, paste);
  });
  ipcMain.handle('terminal:resize', (event, id, cols, rows, slot) => {
    assertTrustedSender(event); terminals.slot(slot).resize(id, cols, rows);
  });
  ipcMain.handle('terminal:send-tracked', (event,id,text)=>{assertTrustedSender(event);return terminal.sendTracked(id,text);});
  ipcMain.handle('prompt:summaries',event=>{assertTrustedSender(event);return terminal.checkpoints.list(currentRepositoryPath ?? '');});
  ipcMain.handle('prompt:patch',(event,id,path,viewId)=>{assertTrustedSender(event);if(typeof id!=='string'||typeof viewId!=='string'||viewId.length>100||typeof path!=='string'||id.length>200||path.length>4096)throw new Error('Invalid checkpoint.');return terminal.checkpoints.patch(currentRepositoryPath ?? '',id,path,viewId);});
  ipcMain.handle('prompt:finish',event=>{assertTrustedSender(event);return terminal.checkpoints.finish(currentRepositoryPath ?? '');});
  ipcMain.handle('terminal:submit-review',(event,id,text)=>{
    assertTrustedSender(event);
    const generation=repositoryGeneration,root=currentRepositoryPath;
    const assertCurrent=()=>{
      assertTrustedSender(event);
      if(event.sender.isDestroyed()||generation!==repositoryGeneration||root!==currentRepositoryPath||!root||terminals.review.read(id,0).state?.cwd!==root)throw new Error('Review repository or renderer changed. Nothing sent.');
    };
    assertCurrent();return terminals.review.submitReview(id,text,assertCurrent);
  });
  ipcMain.handle('review-chat:send',async(event,input)=>{
    assertTrustedSender(event);
    if(!snapshot||snapshot.root!==currentRepositoryPath)throw new Error('Open a repository first.');
    if(!input||typeof input!=='object')throw new Error('Invalid message.');
    const {provider,text,title,resume}=input as Record<string,unknown>;
    if(typeof text!=='string'||(title!==undefined&&(typeof title!=='string'||title.length>200))||(resume!==undefined&&typeof resume!=='string'))throw new Error('Invalid message.');
    assertTerminalProvider(provider);
    return reviewChat.send(snapshot.root,{provider,text,...(title?{title}:{}),...(resume!==undefined?{resume}:{})});
  });
  ipcMain.handle('review-chat:read',(event,revision)=>{assertTrustedSender(event);return reviewChat.read(Number(revision));});
  ipcMain.handle('review-chat:stop',event=>{assertTrustedSender(event);reviewChat.stop();});
  ipcMain.handle('review-chat:reset',event=>{assertTrustedSender(event);reviewChat.reset();});
  ipcMain.handle('terminal:stop', async (event,slot) => {
    assertTrustedSender(event);terminals.slot(slot).reset();
    if(slot==='review')return {checkpointError:null};
    try{await terminal.checkpoints.finish(currentRepositoryPath ?? '');return {checkpointError:null};}
    catch(error){return {checkpointError:error instanceof Error?error.message:String(error)};}
  });
  ipcMain.handle("window:set-theme", (event, theme: unknown) => {
    assertTrustedSender(event);
    if (theme !== "dark" && theme !== "light") throw new Error("Invalid window theme.");
    if (process.platform !== "win32" || !mainWindow) return;
    mainWindow.setTitleBarOverlay(theme === "dark"
      ? { color: "#0f1216", symbolColor: "#d9dde5", height: 44 }
      : { color: "#f7f9fb", symbolColor: "#20262d", height: 44 });
  });

  ipcMain.handle("attachment:save-image", async (event, name: unknown, type: unknown, data: unknown) => {
    assertTrustedSender(event);
    const extensions: Readonly<Record<string, string>> = {
      "image/gif": ".gif",
      "image/jpeg": ".jpg",
      "image/png": ".png",
      "image/webp": ".webp"
    };
    if (typeof name !== "string" || name.length > 255 || typeof type !== "string" || !Object.hasOwn(extensions, type)) {
      throw new Error("Unsupported image attachment.");
    }
    if (!(data instanceof Uint8Array) || data.byteLength === 0 || data.byteLength > 10 * 1024 * 1024) {
      throw new Error("Image attachments must be smaller than 10 MB.");
    }
    attachmentDirectory ??= join(app.getPath("temp"), `rift-code-${process.pid}`);
    await mkdir(attachmentDirectory, { recursive: true });
    const path = join(attachmentDirectory, `${randomUUID()}${extensions[type]}`);
    await writeFile(path, data);
    return path;
  });

  ipcMain.handle("context:paste-image", async (event) => {
    assertTrustedSender(event);
    const image = clipboard.readImage();
    if (image.isEmpty()) return null;
    const data = image.toPNG();
    if (data.byteLength === 0 || data.byteLength > 10 * 1024 * 1024) throw new Error("Clipboard image must be smaller than 10 MB.");
    attachmentDirectory ??= join(app.getPath("temp"), `rift-code-${process.pid}`);
    await mkdir(attachmentDirectory, { recursive: true });
    const path = join(attachmentDirectory, `${randomUUID()}.png`);
    await writeFile(path, data);
    return path;
  });

  ipcMain.handle("review:save-markdown", async (event, name: unknown, content: unknown) => {
    assertTrustedSender(event);
    if (typeof name !== "string" || name.length > 200 || typeof content !== "string" || content.length > 1_000_000) {
      throw new Error("Invalid review document.");
    }
    const safeName = name.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "code-review";
    const result = await dialog.showSaveDialog(mainWindow!, {
      title: "Save code review",
      defaultPath: safeName.endsWith(".md") ? safeName : `${safeName}.md`,
      filters: [{ name: "Markdown", extensions: ["md"] }]
    });
    if (result.canceled || !result.filePath) return false;
    await writeFile(result.filePath, content, "utf8");
    return true;
  });

  ipcMain.handle("repository:open", async (_event, path?: string) => {
    return openRepository(path || initialRepository || process.cwd());
  });

  ipcMain.handle("repository:read-file", async (event, path: unknown) => {
    assertTrustedSender(event);
    const content = await readFile(repositoryFilePath(path), "utf8");
    if (content.length > 20 * 1024 * 1024) throw new Error("The file is too large to edit in Rift.");
    return content;
  });

  ipcMain.handle("repository:search", (event, query: unknown) => {
    assertTrustedSender(event);
    if (!snapshot) throw new Error("No repository is open.");
    if (typeof query !== "string" || !query.trim() || query.length > 200) throw new Error("Enter a search query of up to 200 characters.");
    return searchRepository(snapshot.root, query.trim());
  });

  ipcMain.handle("repository:list-files", (event) => {
    assertTrustedSender(event);
    if (!snapshot) throw new Error("No repository is open.");
    return listRepositoryFiles(snapshot.root);
  });

  ipcMain.handle("repository:read-view-file", (event, path: unknown) => {
    assertTrustedSender(event);
    if (!snapshot || typeof path !== "string" || path.length > 10_000) throw new Error("Invalid repository file.");
    return readRepositoryViewFile(snapshot.root, path);
  });
  ipcMain.handle("repository:write-file", async (event, path: unknown, content: unknown, repositoryRoot: unknown) => {
    assertTrustedSender(event);
    if (typeof content !== "string" || content.length > 20 * 1024 * 1024) throw new Error("The file content is too large.");
    if (typeof repositoryRoot !== "string" || !snapshot || !samePath(repositoryRoot, snapshot.root)) throw new Error("The active repository changed before the file could be saved.");
    await writeFile(repositoryFilePath(path), content, "utf8");
  });

  ipcMain.handle("repository:refresh", async () => {
    if (!currentRepositoryPath) throw new Error("No repository is open.");
    // Every published reload invalidates Context work in flight, and a reload is slow right after a
    // checkout. A refresh that is still waiting in the queue already covers any later request, so
    // those share it; only a refresh asked for after a reload has started needs another one.
    const key = JSON.stringify([currentRepositoryPath, activeComparisonId, activeTargetBranch, repositoryGeneration]);
    if (contextRefreshQueued?.key === key) return contextRefreshQueued.load;
    logInfo("repository refresh requested");
    const queued: {key: string; load: Promise<RepositorySnapshot>} = {key, load: queueRepositoryLoad(currentRepositoryPath, activeComparisonId, activeTargetBranch, repositoryGeneration,
      undefined, () => { if (contextRefreshQueued === queued) contextRefreshQueued = null; }, true)};
    contextRefreshQueued = queued;
    void queued.load.catch(() => { if (contextRefreshQueued === queued) contextRefreshQueued = null; });
    return queued.load;
  });

  ipcMain.handle("repository:compare", async (_event, comparisonId: string) => {
    if (!currentRepositoryPath) throw new Error("No repository is open.");
    if (!snapshot?.comparisons.some((option) => option.id === comparisonId)) {
      throw new Error(`Unknown comparison: ${comparisonId}`);
    }
    const previousComparisonId = activeComparisonId;
    contextComparisonGeneration++;
    logInfo(`comparison selected: ${comparisonId}`);
    activeComparisonId = comparisonId;
    try {
      await contextGenerationManager?.invalidate();
      return await queueRepositoryLoad(currentRepositoryPath, comparisonId, activeTargetBranch, repositoryGeneration);
    } catch (error) {
      activeComparisonId = previousComparisonId;
      throw error;
    }
  });

  ipcMain.handle("repository:target-branch", async (_event, targetBranch: string) => {
    if (!currentRepositoryPath) throw new Error("No repository is open.");
    if (!snapshot?.targetBranches.some((option) => option.ref === targetBranch)) {
      throw new Error(`Unknown target branch: ${targetBranch}`);
    }
    const previousComparisonId = activeComparisonId;
    const previousTargetBranch = activeTargetBranch;
    const generation = repositoryGeneration;
    contextComparisonGeneration++;
    logInfo(`target branch selected: ${targetBranch}`);
    activeComparisonId = "current-branch";
    activeTargetBranch = targetBranch;
    try {
      await contextGenerationManager?.invalidate();
      return await queueRepositoryLoad(currentRepositoryPath, activeComparisonId, targetBranch, generation);
    } catch (error) {
      if (
        repositoryGeneration === generation
        && activeComparisonId === "current-branch"
        && activeTargetBranch === targetBranch
      ) {
        activeComparisonId = previousComparisonId;
        activeTargetBranch = previousTargetBranch;
      }
      throw error;
    }
  });

  ipcMain.handle("repository:patch", async (_event, path: string, fullFile: boolean) => {
    if (!snapshot) throw new Error("No repository is open.");
    if (typeof fullFile !== "boolean") throw new Error("Invalid full-file option.");
    activePatchController?.abort();
    const controller = new AbortController();
    activePatchController = controller;
    const patchSnapshot = snapshot;
    try {
      return await loadFilePatch(patchSnapshot, path, fullFile, controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return { path, patch: "", binary: false };
      throw error;
    } finally {
      if (activePatchController === controller) activePatchController = null;
    }
  });

  ipcMain.handle("repository:choose", async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: "Open Git repository",
      properties: ["openDirectory"]
    });
    if (result.canceled || !result.filePaths[0]) return null;
    return openRepository(result.filePaths[0]);
  });

  ipcMain.handle("context:choose-resources", async (event, kind: unknown) => {
    assertTrustedSender(event);
    if (kind !== "files" && kind !== "directory") throw new Error("Invalid context resource type.");
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: kind === "files" ? "Add files or images to context" : "Add directory to context",
      properties: kind === "files" ? ["openFile", "multiSelections"] : ["openDirectory", "multiSelections"]
    });
    if (result.canceled) return [];
    return result.filePaths.slice(0, 20).map((path) => ({ path, kind: kind === "files" ? "file" : "directory" }));
  });

  ipcMain.handle("agent:list", (event) => {
    assertTrustedSender(event);
    return listAgents();
  });

  ipcMain.handle("agent:models", (event, id: unknown) => {
    assertTrustedSender(event);
    if (typeof id !== "string" || !Object.hasOwn(AGENTS, id)) throw new Error(`Unsupported agent: ${String(id)}`);
    return listAgentModels(id as AgentId);
  });

  ipcMain.handle("agent:sessions", (event, id: unknown) => {
    assertTrustedSender(event);
    if (typeof id !== "string" || !Object.hasOwn(AGENTS, id)) throw new Error(`Unsupported agent: ${String(id)}`);
    return listAgentSessions(id as AgentId);
  });

  ipcMain.handle("agent:session", (event, id: unknown, sessionId: unknown) => {
    assertTrustedSender(event);
    if (typeof id !== "string" || !Object.hasOwn(AGENTS, id)) throw new Error(`Unsupported agent: ${String(id)}`);
    if (typeof sessionId !== "string" || !/^[a-zA-Z0-9_-]{8,100}$/.test(sessionId)) throw new Error("Invalid agent session identifier.");
    return getAgentSession(id as AgentId, sessionId);
  });

  ipcMain.handle("agent:run", async (event, runId: unknown, id: unknown, model: unknown, mode: unknown, prompt: unknown, resourcePaths: unknown, sessionId: unknown) => {
    assertTrustedSender(event);assertGitWorkspaceIdle();
    if (typeof runId !== "string" || !runId || runId.length > 100) throw new Error("Invalid agent run identifier.");
    if (typeof id !== "string" || !Object.hasOwn(AGENTS, id)) throw new Error(`Unsupported agent: ${String(id)}`);
    if (model !== null && (typeof model !== "string" || model.length > 200)) throw new Error("Invalid agent model.");
    if (mode !== "review" && mode !== "edit") throw new Error("Invalid agent mode.");
    if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 100_000) {
      throw new Error("The agent prompt is empty or too large.");
    }
    if (!Array.isArray(resourcePaths) || resourcePaths.length > 28 || resourcePaths.some((path) => (
      typeof path !== "string" || path.length > 10_000
    ))) throw new Error("Invalid agent resources.");
    const availableResourcePaths = resourcePaths.map((path) => resolve(path)).filter(existsSync);
    if (sessionId !== undefined && (typeof sessionId !== "string" || !/^[a-zA-Z0-9_-]{8,100}$/.test(sessionId))) {
      throw new Error("Invalid agent session identifier.");
    }
    gitAgentStarts++;
    try{return await runAgent(runId, id as AgentId, model as string | null, mode, prompt, availableResourcePaths, sessionId as string | undefined);}finally{gitAgentStarts--;}
  });

  ipcMain.handle("agent:interrupt", (event) => {
    assertTrustedSender(event);
    if (activeAgentProcess) {
      const process = activeAgentProcess;
      agentStopReason = "interrupted";
      process.kill("SIGINT");
      setTimeout(() => {
        if (activeAgentProcess === process) process.kill("SIGKILL");
      }, 1_500).unref();
    }
  });

  ipcMain.handle("agent:cancel", (event) => {
    assertTrustedSender(event);
    if (activeAgentProcess) {
      agentStopReason = "cancelled";
      activeAgentProcess.kill("SIGKILL");
    }
  });

  ipcMain.handle("clipboard:write", (event, text: string) => {
    assertTrustedSender(event);
    if (typeof text !== "string" || text.length > 1_000_000) throw new Error("Clipboard content is too large.");
    clipboard.writeText(text);
  });

  ipcMain.handle("repository:reveal", async (event, path: unknown) => {
    assertTrustedSender(event);
    if (!snapshot || typeof path !== "string" || path.length > 10_000) throw new Error("Invalid repository path.");
    shell.showItemInFolder(await safeRepositoryFile(snapshot.root, path));
  });

  ipcMain.handle("update:check", (event) => {
    assertTrustedSender(event);
    return checkForUpdate();
  });

  ipcMain.handle("update:install", (event) => {
    assertTrustedSender(event);
    return installUpdate();
  });

  ipcMain.handle("github:auth-status", (event) => {
    assertTrustedSender(event);
    return githubAuthStatus();
  });

  ipcMain.handle("github:login", (event) => {
    assertTrustedSender(event);
    return loginGitHub();
  });

  ipcMain.handle("github:create-issue", (event, title: unknown, body: unknown) => {
    assertTrustedSender(event);
    return createGitHubIssue(title, body);
  });

  ipcMain.handle("github:open-issue", (event, title: unknown, body: unknown) => {
    assertTrustedSender(event);
    return openGitHubIssueInBrowser(title, body);
  });

}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 940,
    minHeight: 600,
    backgroundColor: "#0b0d10",
    show: false,
    autoHideMenuBar: true,
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden",
    titleBarOverlay: process.platform === "win32"
      ? { color: "#0f1216", symbolColor: "#d9dde5", height: 44 }
      : false,
    trafficLightPosition: { x: 18, y: 18 },
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.webContents.on('render-process-gone', () => { resetSessions(); invalidateContextRenderer(); closeFactoryForRenderer(); });
  mainWindow.webContents.on('destroyed', () => { resetSessions(); invalidateContextRenderer(); closeFactoryForRenderer(); });
  mainWindow.webContents.on('did-start-navigation', (_event, _url, _inPlace, isMainFrame) => { if (isMainFrame) { resetSessions(); invalidateContextRenderer(); closeFactoryForRenderer(); } });
  mainWindow.on('closed', () => { resetSessions(); invalidateContextRenderer(); closeFactoryForRenderer(); });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event) => event.preventDefault());
  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
    if (process.platform === "darwin") app.focus({ steal: true });
    mainWindow?.focus();
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void mainWindow.loadFile(join(__dirname, "../renderer/index.html"));
  }
}

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    const requested = repositoryArgument(argv);
    if (requested && existsSync(requested)) {
      void openRepository(resolve(requested)).then(() => mainWindow?.webContents.send("repository:changed"));
    }
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(process.platform === "darwin"
      ? Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }])
      : null);
    registerGenerationIpc();
    registerIpc();
    registerRemoteIpc();
    registerGitIpc();
    createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

function beforeContextQuit(event: {preventDefault(): void}): void {
  if (contextQuitReady) return;
  event.preventDefault();
  if (contextQuitPending) return;
  contextQuitting = true;
  factoryGeneration++;
  terminals.reset();
  contextQuitPending = (async () => {
    try {
      const cleanup = await Promise.allSettled([factoryManager.close(), contextGenerationManager?.invalidate(), contextManager?.invalidate(), contextRemoteManager?.invalidate()]);
      const failed = cleanup.find(result => result.status === 'rejected');
      if (failed?.status === 'rejected') throw failed.reason;
      // A failed asynchronous quit leaves the existing watcher/attachments usable.
      watcher?.close();
      watcher = null;
      watchedRoot = null;
      if (attachmentDirectory) {
        void rm(attachmentDirectory, { recursive: true, force: true });
        attachmentDirectory = null;
      }
      contextQuitReady = true;
      app.quit();
    } catch (error) {
      contextQuitting = false;
      console.error('Workspace shutdown failed; quit again to retry:', error);
    } finally {
      contextQuitPending = null;
    }
  })();
}
app.on("before-quit", beforeContextQuit);
