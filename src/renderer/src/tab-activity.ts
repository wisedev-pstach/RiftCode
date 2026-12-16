import type {TerminalState,TerminalActivitySnapshot} from '../../shared/terminal';
export type TabActivityStatus='idle'|'starting'|'session-active'|'working'|'waiting'|'response-observed'|'completed'|'ended'|'stopped'|'cancelled'|'error';
/** Renderer-only optional seam. A caller must supply genuinely structured, scoped events, never output heuristics. */
export interface TabActivityEvent {root:string;sessionId:string;runId:string;sequence:number;status:'working'|'waiting'|'completed'|'cancelled'|'error'|'unknown'|'response-observed';reason?:TerminalActivitySnapshot['reason']}
export interface TabActivityInput {root:string;session:TerminalState|null;visible:boolean;starting?:boolean;error?:string;disconnected?:boolean;activity?:TabActivityEvent|null}
export interface TabActivityState {root:string;sessionId:string;status:TabActivityStatus;label:string;attention:boolean;eventKey:string;sequence:number}
export const emptyTabActivity=():TabActivityState=>({root:'',sessionId:'',status:'idle',label:'No session',attention:false,eventKey:'',sequence:-1});
export function advanceTabActivity(previous:TabActivityState,input:TabActivityInput):TabActivityState {
 const session=input.session;
 let status:TabActivityStatus=session&&session.cwd!==input.root?'idle':input.starting?'starting':input.error||input.disconnected?'error':session?.cwd!==input.root?'idle':session.status==='running'?'session-active':session.exitCode===0?'ended':'error';
 if(!session&&!input.starting&&!input.error&&!input.disconnected&&previous.root===input.root&&previous.sessionId)status='stopped';
 const text:Record<TabActivityStatus,string>={idle:'No session',starting:'Starting session', 'session-active':'Session active — turn activity unavailable',working:'Working',waiting:'Waiting for attention','response-observed':'Response received — check result',completed:'Finished processing — check result',ended:'Session ended',stopped:'Session stopped',cancelled:'Cancelled',error:'Failed'};
 const provider=session?.cwd===input.root?{claude:'Claude Code',codex:'Codex',opencode:'OpenCode'}[session.provider]:'';
 const next:TabActivityState={root:input.root,sessionId:session?.cwd===input.root?session.id:'',status,label:provider?`${provider} · ${text[status]}`:text[status],attention:false,eventKey:'',sequence:-1};
 if(status==='stopped')next.sessionId=previous.sessionId;
 const same=previous.root===next.root&&previous.sessionId===next.sessionId;
 // One authority mapping: native activity rides the retained TerminalState read, never renderer IPC injection.
 const observed=session?.activity;
 const event=input.activity??(observed&&session?{root:session.cwd,sessionId:session.id,runId:observed.runId,sequence:observed.revision,status:observed.status,reason:observed.reason}:null);
 if(status==='session-active'&&same&&previous.eventKey){next.status=previous.status;next.label=previous.label;next.eventKey=previous.eventKey;next.sequence=previous.sequence;next.attention=previous.attention&&!input.visible;}
 if(status==='session-active'&&event&&event.root===input.root&&event.sessionId===next.sessionId&&(!same||event.sequence>previous.sequence)){
   next.status=event.status==='unknown'?'session-active':event.status==='working'&&event.reason==='request-submitted'?'starting':event.status;
   const diagnostics:Partial<Record<TerminalActivitySnapshot['reason'],string>>={'provider-idle':'Ready','no-observer-runtime':'No observer runtime — CLI remains usable','settings-unsupported':'Activity settings unsupported — CLI remains usable','waiting-hook':'Waiting for provider hook — activity not yet observed','callback-received':'Provider callback received — waiting for correlated response','correlation-lost':'Activity correlation lost — turn activity unavailable','observer-setup-failed':'Observer setup failed — CLI remains usable'};
   const observation=(event.reason&&diagnostics[event.reason])??(event.reason==='request-submitted'?'Request submitted — policy/start pending':event.reason==='response-stream-observed'?'Responding — assistant text streaming':event.reason==='approval-request-observed'?'Approval request observed':event.reason==='provider-idle-observed'?'Provider idle notification observed':event.reason==='response-failure-observed'?'Response failure observed':text[next.status]);
   next.label=`${provider} · ${observation}`;next.eventKey=`${event.runId}:${event.sequence}`;next.sequence=event.sequence;next.attention=['waiting','completed','cancelled','error','response-observed'].includes(event.status)&&!input.visible;
 }
 if(status==='ended'||status==='error')next.attention=!input.visible;
 if(previous.root===next.root&&previous.sessionId===next.sessionId&&previous.status===next.status&&previous.eventKey===next.eventKey)next.attention=previous.attention&&!input.visible;
 return next;
}