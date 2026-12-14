import type {Buffer} from 'node:buffer';
import type {ContextProvider,RemoteConnection,RemoteErrorCode,RemoteFamily} from '../../shared/remote-context';
/** Main-owned only: never returned over renderer IPC. */
export interface RemoteFetchedDocument {family:RemoteFamily;url:string;title:string;body:string;version:string|null;partial:boolean}
export interface RemoteDriver {
 describe():Promise<RemoteConnection[]>;
 importConnections(provider:ContextProvider,signal:AbortSignal):Promise<RemoteConnection[]>;
 addHttpConnection(label:string,endpoint:string,signal:AbortSignal):Promise<RemoteConnection>;
 addAzureCliConnection(signal:AbortSignal):Promise<RemoteConnection>;
 connect(id:string,signal:AbortSignal):Promise<RemoteConnection>;
 authorize(id:string,signal:AbortSignal):Promise<RemoteConnection>;
 fetch(id:string,url:string,signal:AbortSignal):Promise<RemoteFetchedDocument>;
 forget(id:string,signal:AbortSignal):Promise<void>;
 dispose():Promise<void>;
}
export interface RemoteSecretBox {available():boolean;encrypt(value:string):Buffer;decrypt(value:Buffer):string}
export interface RemoteDriverOptions {
 userData:string;
 chooseConfigFile:(provider:ContextProvider)=>Promise<string|null>;
 confirmStart:(connection:RemoteConnection)=>Promise<boolean>;
 openAuthorization:(url:string)=>Promise<void>;
 secretBox:RemoteSecretBox;
 isCurrent:()=>boolean;
}
export interface RemoteFault extends Error {code:RemoteErrorCode}
