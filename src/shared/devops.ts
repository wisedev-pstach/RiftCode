/** Azure DevOps pull request mode: shared between main (REST, az CLI, git) and the renderer. */

export type DevOpsRepository = {org: string; project: string; repo: string; remote: string; webUrl: string};

export type DevOpsStatus =
  | {kind: 'no-repository'}
  | {kind: 'unsupported'; message: string}
  | {kind: 'no-az'; message: string}
  | {kind: 'signed-out'; message: string; command: string}
  | {kind: 'error'; message: string}
  | {kind: 'ready'; repository: DevOpsRepository; user: string | null};

export type DevOpsPullRequest = {
  id: number; title: string; author: string; isDraft: boolean;
  /** True when the signed-in user created the PR. */
  mine?: boolean;
  source: string; target: string; created: string; url: string; description: string;
};

export type DevOpsComment = {id: number; parentId: number; author: string; content: string; date: string; mine: boolean};

export type DevOpsThread = {
  id: number; status: string;
  /** Repository-relative path, or null for a PR-level thread. */
  filePath: string | null;
  line: number | null; endLine: number | null; side: 'right' | 'left';
  comments: DevOpsComment[];
};

/** One draft to send: a new thread (optionally on a file line) or a reply to an existing thread. */
export type DevOpsPushItem =
  | {kind: 'thread'; key: string; filePath: string | null; line: number | null; endLine: number | null; content: string}
  | {kind: 'reply'; key: string; threadId: number; content: string};

export type DevOpsPushReceipt = {key: string; threadId: number; commentId: number};

export type DevOpsResult<T> = {ok: true; value: T} | {ok: false; message: string; status?: DevOpsStatus};

export interface DevOpsApi {
  status(): Promise<DevOpsStatus>;
  /** Runs `az login` for the organization's tenant (opens the browser), then reports the new status. */
  login(): Promise<DevOpsStatus>;
  pullRequests(): Promise<DevOpsResult<DevOpsPullRequest[]>>;
  /** Checks out the PR's source branch (tracking the remote) and returns the remote target ref to compare against. */
  checkout(input: {id: number}): Promise<DevOpsResult<{branch: string; targetRef: string; warning: string | null}>>;
  threads(input: {id: number}): Promise<DevOpsResult<DevOpsThread[]>>;
  /** Writes the PR description and linked work items to a private Markdown file for Context. */
  contextFile(input: {id: number}): Promise<DevOpsResult<{path: string; label: string; links: string[]}>>;
  /** Sends drafts. Only called after the user confirmed the exact list in Rift. */
  /** Stops at the first failure; `sent` lists what reached DevOps before it, so a retry never posts twice. */
  push(input: {id: number; items: DevOpsPushItem[]}): Promise<DevOpsResult<{sent: DevOpsPushReceipt[]; error: string | null}>>;
}
