import type {TerminalProvider} from './terminal';

/** One entry of the Review conversation, rendered as a chat instead of a terminal. */
export type ReviewChatItem =
 | {id:number;kind:'user';text:string;title?:string}
 | {id:number;kind:'assistant';text:string;live?:boolean}
 | {id:number;kind:'tool';name:string;detail:string;status:'running'|'done'|'failed'}
 | {id:number;kind:'notice';tone:'info'|'error';text:string};

export interface ReviewChatState {
 /** Bumped on every change; the renderer reads only when it moved. */
 revision:number;
 provider:TerminalProvider|null;
 /** Provider conversation id once known; follow-ups continue it. */
 conversation:string|null;
 status:'idle'|'working';
 /** Turn start time while working (ms since epoch). */
 startedAt:number|null;
 cwd:string|null;
 items:ReviewChatItem[];
}

export interface ReviewChatSend {provider:TerminalProvider;text:string;title?:string;resume?:string}
export interface ReviewChatApi {
 send(input:ReviewChatSend):Promise<void>;
 read(revision:number):Promise<ReviewChatState|null>;
 stop():Promise<void>;
 reset():Promise<void>;
}

/** Git commands a reviewer may run without asking: read-only inspection only. */
export const REVIEW_GIT_TOOLS=['git diff','git log','git show','git status','git blame','git merge-base','git rev-parse','git ls-files','git cat-file'];
