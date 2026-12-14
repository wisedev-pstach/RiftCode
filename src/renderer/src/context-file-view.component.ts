import {Component,ChangeDetectionStrategy,EventEmitter,Input,Output} from '@angular/core';
import type {ContextEvidence,ContextRisk,FileParticipation,FileReference,SemanticFile} from '../../shared/context-generation';
import {NgTemplateOutlet} from '@angular/common';
import {ContextRoleComponent} from './context-semantic-parts.component';

interface Group {kind:string;items:FileReference[]}
const SHOWN=5;

/** One changed file: summary, flow timeline, rated risks and where it is used in the repository. */
@Component({selector:'rift-context-file',standalone:true,imports:[ContextRoleComponent,NgTemplateOutlet],changeDetection:ChangeDetectionStrategy.OnPush,
 template:`<ng-template #claimTpl let-c><p>{{c.text}}@if(c.evidence.length){<span class="cites">@for(e of c.evidence;track $index){@if(e.path){<button class="cite" (click)="go(e)" [title]="e.path+':'+e.line">{{cite(e)}}</button>}@else{<span class="cite" [title]="e.sourceId || ''">source</span>}}</span>}</p>@if(c.uncertainty){<span class="unsure">{{c.uncertainty}}</span>}</ng-template>
@if(file){
 <header class="head"><div class="name"><strong [title]="file.path">{{base(file.path)}}</strong><span class="dir" [title]="file.path">{{dir(file.path)}}</span></div><div class="tools"><rift-context-role [role]="file.role"></rift-context-role>@if(canRecreate){<button class="icon" (click)="recreate.emit()" [disabled]="recreateDisabled" title="Recreate explanation — uses the previous explanation, the current code and your recent Agent conversation" aria-label="Recreate explanation"><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9"/><path d="M13.5 2.5v3h-3"/></svg></button>}</div></header>
 @if(note){<p class="note">{{note}}</p>}
 <section class="lead"><ng-container *ngTemplateOutlet="claimTpl; context:{$implicit:file.what}"></ng-container></section>
 <dl class="facts"><dt>Why</dt><dd><ng-container *ngTemplateOutlet="claimTpl; context:{$implicit:file.purpose}"></ng-container></dd>@if(!derivedPlacement()){<dt>Where</dt><dd><ng-container *ngTemplateOutlet="claimTpl; context:{$implicit:file.placement}"></ng-container></dd>}</dl>

 @if(file.flows?.length){<h4>Flow</h4><ol class="flow">@for(step of file.flows;track $index){<li><span class="dot">{{$index+1}}</span><div><ng-container *ngTemplateOutlet="claimTpl; context:{$implicit:step}"></ng-container></div></li>}</ol>}

 <h4>Risks @if(risks().length){<span class="count">{{risks().length}}</span>}</h4>
 @if(risks().length){<ul class="risks">@for(risk of risks();track $index){<li [attr.data-severity]="risk.severity"><span class="sev">{{risk.severity}}</span><div><ng-container *ngTemplateOutlet="claimTpl; context:{$implicit:risk}"></ng-container></div></li>}</ul>}
 @else{<p class="none">No concrete risks found.</p>}

 <h4>Used in the codebase</h4>
 @if(!participation){<p class="none">Looking up references…</p>}
 @else{
  @if(groups().length){@for(group of groups();track group.kind){<div class="group"><span class="kind">{{group.kind}} <span class="count">{{group.items.length}}</span></span><div class="links">@for(ref of shown(group);track $index){<button class="link" (click)="go(ref)" [title]="ref.path+':'+ref.line">{{stem(ref.name)}}<span class="ln">:{{ref.line}}</span></button>}@if(group.items.length>limit && !expanded.has(group.kind)){<button class="more" (click)="expand(group.kind)">+{{group.items.length-limit}} more</button>}</div></div>}}
  @else{<p class="none">No other files in the repository reference this file's types.</p>}
  @if(participation.uses.length){<div class="group"><span class="kind">Depends on</span><div class="links">@for(ref of participation.uses;track $index){<button class="link" (click)="go(ref)" [title]="ref.path+':'+ref.line">{{ref.name}}</button>}</div></div>}
 }

 @if(docs().length){<h4>Related docs <span class="count">{{docs().length}}</span></h4>
  <ul class="docs">@for(doc of docs();track doc.id){<li><button class="doc" (click)="openSources.emit(doc.id)" [title]="'Open Sources · '+doc.label"><span class="doc-title">{{docTitle(doc.label)}}</span>@if(doc.cited){<span class="cited">cited by agent</span>}</button>
   @if(doc.excerpt){<p class="excerpt">mentions <code>{{doc.name}}</code>@if(doc.hits>1){ · {{doc.hits}}×}: “{{doc.excerpt}}”</p>}</li>}</ul>}

 @if(file.requirements?.length){<h4>Requirements <span class="count">{{file.requirements!.length}}</span></h4>
  <ul class="reqs">@for(req of file.requirements;track $index){<li><span class="req-id">{{reqId(req.text)}}</span><div><ng-container *ngTemplateOutlet="claimTpl; context:{$implicit:reqRest(req)}"></ng-container></div></li>}</ul>}
}`,
 styles:[`:host{display:block;font-size:12px}
 .tools{display:flex;align-items:center;gap:6px;flex:none}.icon{display:grid;place-items:center;width:24px;height:24px;padding:0;border-radius:4px;border:1px solid var(--ws-line);background:none;color:var(--ws-muted);cursor:pointer}.icon:hover:not(:disabled){color:var(--ws-accent);border-color:var(--ws-accent)}.icon:disabled{opacity:.45;cursor:default}.icon:focus-visible{outline:2px solid var(--ws-accent)}
 .head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;margin:2px 0 10px}.name{display:flex;flex-direction:column;min-width:0}.name strong{font-size:13px;overflow-wrap:anywhere}.dir{font-size:10px;color:var(--ws-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;direction:rtl;text-align:left}
 .note{font-size:11px;color:var(--ws-muted);margin:0 0 8px}
 p{margin:0;line-height:1.55;overflow-wrap:anywhere}.lead p{font-size:13px;color:var(--ws-text)}
 .facts{display:grid;grid-template-columns:auto 1fr;gap:6px 10px;margin:12px 0 4px}.facts dt{font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:var(--ws-muted);padding-top:2px}.facts dd{margin:0}
 h4{display:flex;align-items:center;gap:6px;margin:16px 0 8px;font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.08em;color:var(--ws-muted)}
 .count{font-size:10px;font-weight:600;padding:0 5px;border-radius:8px;background:var(--ws-hover,#80808018);color:var(--ws-muted);letter-spacing:0}
 .flow{list-style:none;margin:0;padding:0}.flow li{position:relative;display:grid;grid-template-columns:20px 1fr;gap:8px;padding-bottom:10px}.flow li:not(:last-child)::before{content:'';position:absolute;left:9.5px;top:20px;bottom:0;width:1px;background:var(--ws-line)}
 .dot{width:20px;height:20px;border-radius:50%;display:grid;place-items:center;font-size:10px;font-weight:600;border:1px solid var(--ws-accent);color:var(--ws-accent);background:var(--ws-canvas)}
 .risks{list-style:none;margin:0;padding:0;display:grid;gap:6px}.risks li{display:grid;grid-template-columns:auto 1fr;gap:8px;align-items:start;padding:6px 8px;border-radius:4px;border:1px solid var(--ws-line);border-left-width:3px}
 .sev{font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;padding:1px 5px;border-radius:3px;margin-top:2px}
 [data-severity=high]{border-left-color:#e5534b}[data-severity=high] .sev{background:#e5534b26;color:#ff7b72}
 [data-severity=medium]{border-left-color:#d4a72c}[data-severity=medium] .sev{background:#d4a72c26;color:#e3b341}
 [data-severity=low]{border-left-color:var(--ws-line)}[data-severity=low] .sev{background:var(--ws-hover,#80808018);color:var(--ws-muted)}
 .none{color:var(--ws-muted);font-size:11px}
 .group{display:grid;grid-template-columns:110px 1fr;gap:8px;align-items:start;padding:4px 0}.kind{font-size:11px;color:var(--ws-muted);padding-top:3px}
 .links{display:flex;flex-wrap:wrap;gap:4px}
 .link,.more,.cite{font:inherit;font-size:11px;line-height:18px;padding:0 6px;border-radius:3px;border:1px solid var(--ws-line);background:none;color:var(--ws-text);cursor:pointer;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .link:hover,.cite:hover{border-color:var(--ws-accent);color:var(--ws-accent)}.link:focus-visible,.more:focus-visible,.cite:focus-visible{outline:2px solid var(--ws-accent)}
 .ln{color:var(--ws-muted)}.more{color:var(--ws-muted);border-style:dashed}
 .cites{display:inline-flex;flex-wrap:wrap;gap:3px;margin-left:4px;vertical-align:1px}.cite{font-size:10px;line-height:16px;padding:0 4px;color:var(--ws-muted)}
 .docs{list-style:none;margin:0;padding:0;display:grid;gap:8px}.doc{display:flex;align-items:center;gap:6px;width:100%;text-align:left;font:inherit;font-size:12px;padding:0;border:0;background:none;color:var(--ws-text);cursor:pointer}.doc:hover .doc-title{color:var(--ws-accent);text-decoration:underline}.doc:focus-visible{outline:2px solid var(--ws-accent)}.doc-title{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.cited{flex:none;font-size:9px;text-transform:uppercase;letter-spacing:.06em;padding:1px 5px;border-radius:3px;border:1px solid var(--ws-accent);color:var(--ws-accent)}.excerpt{margin-top:2px;font-size:11px;color:var(--ws-muted)}.excerpt code{font-size:10.5px;color:var(--ws-text)}
 .reqs{list-style:none;margin:0;padding:0;display:grid;gap:6px}.reqs li{display:grid;grid-template-columns:auto 1fr;gap:8px;align-items:start}.req-id{font-size:10px;font-weight:700;line-height:18px;padding:0 6px;border-radius:3px;background:color-mix(in srgb,var(--ws-accent) 16%,transparent);color:var(--ws-accent);white-space:nowrap;max-width:120px;overflow:hidden;text-overflow:ellipsis}
 .unsure{display:block;margin-top:2px;font-size:10.5px;color:var(--ws-muted);font-style:italic}`]})
export class ContextFileViewComponent {
 @Input() file:SemanticFile|null=null;@Input() participation:FileParticipation|null=null;@Input() note='';@Input() canRecreate=false;@Input() recreateDisabled=false;@Output() readonly recreate=new EventEmitter<void>();@Input() sources:{id:string;label:string}[]=[];@Output() readonly openSources=new EventEmitter<string>();
 @Output() readonly navigate=new EventEmitter<ContextEvidence>();
 readonly limit=SHOWN;readonly expanded=new Set<string>();
 derivedPlacement():boolean{return /^Derived by Rift/.test(this.file?.placement.uncertainty??'');}
 /** Docs that mention this file, plus sources the agent cited in its explanation. */
 docs():{id:string;label:string;name:string;excerpt:string;hits:number;cited:boolean}[]{
  const f=this.file;if(!f)return [];
  const claims=[f.what,f.purpose,f.placement,f.watchFor,...(f.flows??[]),...(f.risks??[])];
  const cited=new Set(claims.flatMap(c=>c.evidence.map(e=>e.sourceId)).filter((id):id is string=>!!id&&id!=='manual-background'));
  const found=(this.participation?.docs??[]).map(d=>({...d,cited:cited.has(d.id)}));
  for(const id of cited)if(!found.some(d=>d.id===id)){const s=this.sources.find(x=>x.id===id);if(s)found.push({id,label:s.label,name:'',excerpt:'',hits:0,cited:true});}
  return found.sort((a,b)=>Number(b.cited)-Number(a.cited)||b.hits-a.hits);}
 docTitle(label:string):string{return label.replace(/^(Retrieved content|Local attached evidence|Reference only) · /,'').replace(/ · (page not fetched|ready|current|stale)$/,'');}
 /** "FR-3 — text" / "AC2: text" → id badge and remaining text. */
 reqId(text:string):string{const m=/^\s*\**([A-Z]{1,6}[-‑ ]?\d+(?:\.\d+)*|[^—:–\-]{1,40}?)\**\s*[—:–-]\s+/.exec(text);return m?m[1].trim():'Requirement';}
 reqRest(c:import('../../shared/context-generation').ContextClaim){const id=this.reqId(c.text);if(id==='Requirement')return c;const at=c.text.indexOf(id);return {...c,text:c.text.slice(at+id.length).replace(/^\**\s*[—:–-]\s+/,'')};}
 risks():ContextRisk[]{const f=this.file;if(!f)return [];if(f.risks)return f.risks;
  // Older saved explanations have one "watch for" note and no rating.
  return /^No (obvious |concrete )?risk/i.test(f.watchFor.text)?[]:[{...f.watchFor,severity:'medium'}];}
 groups():Group[]{const map=new Map<string,FileReference[]>();for(const r of this.participation?.usedBy??[])map.set(r.kind,[...(map.get(r.kind)??[]),r]);return [...map].map(([kind,items])=>({kind,items}));}
 shown(group:Group):FileReference[]{return this.expanded.has(group.kind)?group.items:group.items.slice(0,SHOWN);}
 expand(kind:string):void{this.expanded.add(kind);}
 base(path:string):string{return path.split('/').pop()!;}
 dir(path:string):string{return path.includes('/')?path.slice(0,path.lastIndexOf('/')):'';}
 stem(name:string):string{return name.replace(/\.[^.]+$/,'');}
 cite(e:ContextEvidence):string{if(!e.path)return 'source';return e.path===this.file?.path?`L${e.line}`:`${this.stem(this.base(e.path))}:${e.line}`;}
 go(ref:FileReference|ContextEvidence):void{this.navigate.emit(ref as ContextEvidence);}
}

