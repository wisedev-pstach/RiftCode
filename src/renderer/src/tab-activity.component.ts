import {Component,Input,OnChanges} from '@angular/core';
import type {TerminalState} from '../../shared/terminal';
import {advanceTabActivity,emptyTabActivity,type TabActivityEvent} from './tab-activity';
/** An inert inside-border overlay: no terminal ownership or native side effects. */
@Component({selector:'rift-tab-activity',standalone:true,host:{'[attr.data-status]':'state.status','[attr.data-attention]':'state.attention'},template:`
 <svg aria-hidden="true" focusable="false"><rect class="activity-base" rx="4" pathLength="100"/><rect class="activity-trail" rx="4" pathLength="100"/></svg>
 <i class="activity-dot" aria-hidden="true">{{mark}}</i><span class="activity-status" role="status" aria-live="polite" aria-atomic="true">{{state.label}}{{state.attention?' · Unread attention':''}}</span>`,styles:[`
 :host{position:absolute;inset:0;pointer-events:none;overflow:hidden;border-radius:inherit;--activity:#78c9de;--activity-base:#a391df}
 svg{position:absolute;inset:0;width:100%;height:100%;overflow:hidden;fill:none;pointer-events:none}
 rect{x:1.5px;y:1.5px;width:calc(100% - 3px);height:calc(100% - 3px);stroke:var(--activity);stroke-width:1.5px;vector-effect:non-scaling-stroke}
 .activity-base{opacity:.3;stroke:var(--activity-base)}
 .activity-trail{stroke-dasharray:16 84;stroke-linecap:round;filter:drop-shadow(0 0 1px var(--activity));animation:none}
 /* Structured processing animates from submission until the turn stops; liveness alone does not. */
 :host([data-status="starting"]) .activity-trail,:host([data-status="working"]) .activity-trail{animation:tab-outline-orbit 2.2s linear infinite}
 :host([data-status="response-observed"]),:host([data-status="completed"]){--activity:#75cba8;--activity-base:#75cba8}
 :host([data-status="waiting"]),:host([data-status="error"]),:host([data-status="cancelled"]),:host([data-status="stopped"]){--activity:#dfb36b;--activity-base:#dfb36b}
 :host([data-status="response-observed"]) .activity-trail,:host([data-status="completed"]) .activity-trail{stroke-dasharray:none;opacity:1;filter:none}
 :host([data-status="error"]) .activity-trail,:host([data-status="cancelled"]) .activity-trail,:host([data-status="waiting"]) .activity-trail,:host([data-status="stopped"]) .activity-trail{stroke-dasharray:2 3;filter:none}
 .activity-dot{position:absolute;right:3px;top:3px;display:none;width:9px;height:9px;line-height:9px;border-radius:50%;font: bold 9px/9px ui-monospace,monospace;color:var(--activity);font-style:normal;text-align:center}
 :host([data-attention="true"]) .activity-dot,:host([data-status="response-observed"]) .activity-dot,:host([data-status="completed"]) .activity-dot{display:block}
 :host([data-status="idle"]) svg{display:none}
 /* Live session without an observed turn (e.g. right after resume): a quiet outline, never a frozen orbit segment. */
 :host([data-status="session-active"]) .activity-trail,:host([data-status="ended"]) .activity-trail{display:none}
 .activity-status{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}
 @keyframes tab-outline-orbit{from{stroke-dashoffset:0}to{stroke-dashoffset:-100}}
 @media(prefers-reduced-motion:reduce){.activity-trail{animation:none!important;filter:none!important}:host([data-status="working"]) .activity-trail{stroke-dasharray:2 4}:host([data-status="starting"]) .activity-trail{stroke-dasharray:2 4}:host([data-status="starting"]) .activity-dot,:host([data-status="working"]) .activity-dot{display:block}}
 :host-context([data-theme="light"]){--activity:#23758a;--activity-base:#7561a6}
 :host-context([data-theme="light"]):host([data-status="response-observed"]),:host-context([data-theme="light"]):host([data-status="completed"]){--activity:#237855;--activity-base:#237855}
 :host-context([data-theme="light"]):host([data-status="error"]),:host-context([data-theme="light"]):host([data-status="cancelled"]),:host-context([data-theme="light"]):host([data-status="waiting"]),:host-context([data-theme="light"]):host([data-status="stopped"]){--activity:#95600d;--activity-base:#95600d}
 `]})
export class TabActivityComponent implements OnChanges {
 @Input() root='';@Input() session:TerminalState|null=null;@Input() visible=false;@Input() starting=false;@Input() error='';@Input() disconnected=false;@Input() activity:TabActivityEvent|null=null;
 state=emptyTabActivity();
 get label():string{return `${this.state.label}${this.state.attention?' · Unread attention':''}`;}
 get mark():string{return this.state.status==='response-observed'||this.state.status==='completed'?'✓':this.state.status==='error'||this.state.status==='waiting'?'!':this.state.status==='cancelled'||this.state.status==='stopped'?'−':'·';}
 ngOnChanges():void {this.state=advanceTabActivity(this.state,this);}
}
