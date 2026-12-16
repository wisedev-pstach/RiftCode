export type GitScope={repositoryToken:string;comparisonToken:string};
export type GitBranch={id:string;name:string;current:boolean};
export type GitRemote={id:string;name:string;displayDestination:string};
export type GitChangedPath={path:string;status:string;staged:boolean;unstaged:boolean;untracked:boolean};
export type GitCommit={oid:string;subject:string;author:string;date:string};
export type GitWorkspaceState={scope:GitScope;stateToken:string;branch:string|null;head:string|null;upstream:string|null;pullFrom?:string|null;branches:GitBranch[];remotes:GitRemote[];changes:GitChangedPath[];commits:GitCommit[];busyReason:string|null;partial:boolean};
export type GitAction={kind:'checkout';branchId:string}|{kind:'creation-checkout-master';discardChanges:boolean}|{kind:'commit';paths:string[];message:string}|{kind:'fetch';remoteId:string}|{kind:'pull'}|{kind:'push'}|{kind:'merge';branchId:string};
export type GitWorkspaceResult<T>={ok:true;value:T}|{ok:false;code:'invalid'|'stale'|'busy'|'dirty'|'unsupported'|'conflict'|'cancelled'|'timeout'|'failed';message:string};
export type GitOperationReceipt={kind:GitAction['kind'];detail:string;oid:string|null;state:GitWorkspaceState};
export interface GitWorkspaceApi{
 load(input:{requestId:string}):Promise<GitWorkspaceResult<GitWorkspaceState>>;
 execute(input:{requestId:string;scope:GitScope;stateToken:string;action:GitAction}):Promise<GitWorkspaceResult<GitOperationReceipt>>;
 cancel(input:{requestId:string}):Promise<GitWorkspaceResult<boolean>>;
}
