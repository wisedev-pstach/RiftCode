import {Component,HostListener,Input,OnChanges,OnDestroy,SimpleChanges} from '@angular/core';
/** Preview of the existing renderer buffer, not another terminal or native subscription. */
@Component({selector:'rift-terminal-peek',standalone:true,template:`
 @if(open){<section role="dialog" [attr.aria-label]="name+' terminal preview'" [style.top.px]="top" [style.right.px]="right" (mouseenter)="keep()" (mouseleave)="leave()" (focusout)="leave()">
 <header><strong>{{name}}</strong><button type="button" (click)="pinned=!pinned;keep()" [attr.aria-pressed]="pinned" aria-label="Pin terminal preview">{{pinned?'Unpin':'Pin'}}</button><button type="button" (click)="close()" aria-label="Close terminal preview">×</button></header>
 <p role="status">{{status}}</p><small>Visible terminal output · last 12 lines</small><pre>{{source?.previewTail() ?? 'No session'}}</pre>
 </section>}`,styles:[`
 :host{display:contents}section{position:fixed;z-index:10000;width:min(360px,calc(100vw - 70px));max-height:300px;box-sizing:border-box;padding:10px;background:#161b22;color:#e3e9f1;border:1px solid #566477;border-radius:8px;box-shadow:0 6px 22px #0006;font:12px/1.4 system-ui;text-align:left;writing-mode:horizontal-tb}
 header{display:flex;align-items:center;gap:8px}strong{flex:1}button{font:inherit;color:inherit;background:transparent;border:1px solid #64748b;border-radius:4px;padding:3px 8px;cursor:pointer}button:focus-visible{outline:2px solid #78c9de}p{margin:7px 0;color:#9ed7e3}small{font-size:10px;color:#a9b5c6}pre{margin:6px 0 0;max-height:190px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:11px/1.4 ui-monospace,monospace;user-select:text}
 :host-context([data-theme="light"]) section{background:#f8fafc;color:#243142;border-color:#9aaabd}:host-context([data-theme="light"]) p{color:#23657a}:host-context([data-theme="light"]) small{color:#536479}
 `]})
export class TerminalPeekComponent implements OnChanges,OnDestroy {
 @Input() name='Agent';@Input() status='No session';@Input() root='';@Input() source:{previewTail():string}|undefined;
 open=false;pinned=false;top=0;right=0;private timer?:ReturnType<typeof setTimeout>;private anchor?:HTMLElement;private restoringFocus=false;
 show(target:EventTarget|null):void {if(this.restoringFocus||!(target instanceof HTMLElement))return;this.keep();this.anchor=target;const rect=target.getBoundingClientRect();this.top=Math.max(8,Math.min(rect.top,window.innerHeight-310));this.right=Math.max(8,window.innerWidth-rect.left+8);this.open=true;}
 keep():void{clearTimeout(this.timer);}
 leave():void{this.keep();this.timer=setTimeout(()=>{if(!this.pinned&&!this.anchor?.matches(':focus')&&!document.activeElement?.closest('rift-terminal-peek section'))this.open=false;},180);}
 close():void{this.keep();this.open=false;this.pinned=false;if(document.activeElement?.closest('rift-terminal-peek')){this.restoringFocus=true;this.anchor?.focus();this.restoringFocus=false;}}
 @HostListener('document:keydown',['$event']) escape(event:KeyboardEvent):void {if(event.key==='Escape'&&this.open){event.preventDefault();this.close();}}
 ngOnChanges(changes:SimpleChanges):void{if(changes['root']&&!changes['root'].firstChange)this.close();}
 ngOnDestroy():void{this.keep();}
}
