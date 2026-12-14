export type ContextProvider='claude'|'codex'|'opencode';
export type RemoteFamily='confluence'|'azure-devops';
export interface RemoteScope {repositoryToken:string;comparisonToken:string}
export interface RemoteRequest {scope:RemoteScope;requestId:string}
export type RemoteErrorCode='invalid'|'stale'|'cancelled'|'timeout'|'unavailable'|'unsupported'|'auth-required'|'configuration-changed';
export type RemoteResult<T>={ok:true;requestId:string;scope:RemoteScope;value:T}|{ok:false;requestId:string;code:RemoteErrorCode;message:string};
export interface RemoteConnection {
 id:string;label:string;originProvider:ContextProvider|null;transport:'stdio'|'https'|'azure-cli';
 status:'disconnected'|'connected'|'auth-required'|'configuration-changed'|'unavailable'|'unsupported';
 endpointOrigin:string|null;detail:string;
}
export interface RemoteSnapshot {
 id:string;connectionId:string;family:RemoteFamily;url:string;title:string;body:string;
 version:string|null;fetchedAt:number;lastAttemptAt:number;lastError:string|null;
 included:boolean;partial:boolean;contentHash:string;
}
export interface RemoteContextState {connections:RemoteConnection[];sources:RemoteSnapshot[]}
export interface RemoteContextApi {
 load(input:{requestId:string}):Promise<RemoteResult<RemoteContextState>>;
 importConnections(input:RemoteRequest&{provider:ContextProvider}):Promise<RemoteResult<RemoteConnection[]>>;
 addHttpConnection(input:RemoteRequest&{label:string;endpoint:string}):Promise<RemoteResult<RemoteConnection>>;
 addAzureCliConnection(input:RemoteRequest):Promise<RemoteResult<RemoteConnection>>;
 connect(input:RemoteRequest&{connectionId:string}):Promise<RemoteResult<RemoteConnection>>;
 authorize(input:RemoteRequest&{connectionId:string}):Promise<RemoteResult<RemoteConnection>>;
 fetch(input:RemoteRequest&{connectionId:string;url:string;sourceId:string|null}):Promise<RemoteResult<RemoteSnapshot>>;
 setIncluded(input:RemoteRequest&{sourceId:string;included:boolean}):Promise<RemoteResult<RemoteSnapshot>>;
 removeSource(input:RemoteRequest&{sourceId:string}):Promise<RemoteResult<null>>;
 forgetConnection(input:RemoteRequest&{connectionId:string}):Promise<RemoteResult<null>>;
 cancel(input:{requestId:string}):Promise<void>;
}
