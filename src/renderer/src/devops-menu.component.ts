import {NgTemplateOutlet} from '@angular/common';
import {ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, signal} from '@angular/core';
import type {DevOpsApi, DevOpsPullRequest, DevOpsStatus} from '../../shared/devops';

type PullRequestFilter = 'all' | 'mine' | 'others' | 'ready' | 'draft';
const FILTER_KEY = 'rift:devops-pr-filter';
const FILTERS: Record<PullRequestFilter, (pr: DevOpsPullRequest) => boolean> = {
  all: () => true, mine: pr => !!pr.mine, others: pr => !pr.mine, ready: pr => !pr.isDraft, draft: pr => pr.isDraft
};
function savedFilter(): PullRequestFilter {
  try {const saved = localStorage.getItem(FILTER_KEY); return saved && saved in FILTERS ? saved as PullRequestFilter : 'all';} catch {return 'all';}
}

/** Header integrations: Azure DevOps pull requests (sign-in via az CLI, PR picker) and a GitHub placeholder. */
@Component({
  selector: 'rift-devops-menu',
  standalone: true,
  imports: [NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="integration-divider" aria-hidden="true"></span>
    <button class="integration-button devops-button" [class.active]="activePr" [class.busy]="busy" (click)="toggle($event)" [attr.aria-expanded]="open()" aria-haspopup="dialog"
      [attr.aria-label]="activePr ? 'Azure DevOps · pull request ' + activePr.id : 'Azure DevOps pull requests'" [title]="activePr ? 'DevOps mode · PR ' + activePr.id + ': ' + activePr.title : 'Review an Azure DevOps pull request'">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M14.5 3.9v7.9l-3.3 2.7-5.1-1.9v1.9L3.2 10.8l8.4.7V2.3zM11.7 4.3 6.9 1.5v1.9L2.4 4.8 1.5 6v2.7l1.9.8V5.9z"/></svg>
      <span>{{ activePr ? 'PR ' + activePr.id : 'DevOps' }}</span>
      @if (activePr?.isDraft) { <small class="pr-draft">Draft</small> }
    </button>
    <button class="integration-button github-button" aria-disabled="true" aria-label="GitHub · coming soon" data-tip="Coming soon" (click)="$event.preventDefault()">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 .7a7.3 7.3 0 0 0-2.3 14.2c.4.1.5-.2.5-.4v-1.3c-2 .4-2.5-.9-2.5-.9-.3-.8-.8-1.1-.8-1.1-.7-.5 0-.5 0-.5.7.1 1.1.8 1.1.8.7 1.1 1.7.8 2.1.6.1-.5.3-.8.5-1-1.6-.2-3.3-.8-3.3-3.6 0-.8.3-1.4.8-1.9-.1-.2-.3-.9.1-1.9 0 0 .6-.2 2 .8a7 7 0 0 1 3.7 0c1.4-1 2-.8 2-.8.4 1 .2 1.7.1 1.9.5.5.8 1.1.8 1.9 0 2.8-1.7 3.4-3.3 3.6.3.2.5.7.5 1.4v2.1c0 .2.1.5.5.4A7.3 7.3 0 0 0 8 .7z"/></svg>
      <span>GitHub</span>
    </button>
    @if (open()) {
      <div class="devops-backdrop" (click)="open.set(false)"></div>
      <section class="devops-panel" role="dialog" aria-label="Azure DevOps pull requests" [style.top.px]="position().top" [style.left.px]="position().left" (keydown.escape)="open.set(false)">
        @if (activePr) {
          <div class="devops-active">
            <div><small>DevOps mode</small><strong>PR {{ activePr.id }} · {{ activePr.title }}</strong><span>{{ activePr.source }} → {{ activePr.target }}</span></div>
            <div class="devops-active-actions">
              <button (click)="refresh.emit(); open.set(false)" [disabled]="!!busy">Refresh comments</button>
              <a [href]="activePr.url" target="_blank" rel="noopener">Open in DevOps</a>
              <button (click)="exit.emit(); open.set(false)">Leave DevOps mode</button>
            </div>
          </div>
        }
        @if (busy) { <p class="devops-note" role="status"><span class="devops-spinner" aria-hidden="true"></span>{{ busy }}</p> }
        @switch (status()?.kind) {
          @case (undefined) {
            <div class="devops-list-head" role="status"><span>Connecting to Azure DevOps…</span><span class="devops-spinner" aria-hidden="true"></span></div>
            <div class="devops-search devops-skeleton-bar" aria-hidden="true"></div>
            <div class="devops-list" aria-hidden="true"><ng-container [ngTemplateOutlet]="skeleton" /></div>
          }
          @case ('no-repository') { <p class="devops-note">Open a repository first.</p> }
          @case ('unsupported') { <p class="devops-note">{{ message() }}</p> }
          @case ('no-az') {
            <div class="devops-problem" role="alert"><strong>Azure CLI not found</strong><p>Rift signs in to Azure DevOps through the Azure CLI. Install it, sign in once, then retry:</p><code>{{ installCommand }}</code><code>az login</code><button (click)="load()">Retry</button></div>
          }
          @case ('signed-out') {
            <div class="devops-problem" role="alert"><strong>Sign in to Azure DevOps</strong><p>{{ message() }}</p>
              @if (signingIn()) { <p class="devops-note"><span class="devops-spinner" aria-hidden="true"></span>Finish the sign-in in your browser…</p> }
              @else { <button class="devops-primary" (click)="signIn()">Sign in with Azure CLI</button> }
              <details><summary>Or run it yourself</summary><code>{{ command() }}</code></details>
              <button (click)="load()" [disabled]="signingIn()">Retry</button></div>
          }
          @case ('error') { <div class="devops-problem" role="alert"><p>{{ message() }}</p><button (click)="load()">Retry</button></div> }
          @case ('ready') {
            <div class="devops-list-head"><span>Open pull requests · {{ repoName() }}</span>@if (loading()) { <span class="devops-spinner" role="status" aria-label="Loading pull requests"></span> } @else { <button (click)="load()" aria-label="Reload pull requests" title="Reload">↻</button> }</div>
            <input class="devops-search" type="search" placeholder="Search by title, number, branch or author" aria-label="Search pull requests" [value]="query()" (input)="query.set($any($event.target).value)">
            <div class="devops-filters" role="group" aria-label="Filter pull requests">
              @for (option of filters; track option.id) {
                <button type="button" class="devops-filter" [class.selected]="filter() === option.id" [attr.aria-pressed]="filter() === option.id" (click)="setFilter(option.id)">{{ option.label }}@if (prs() !== null) { <small>{{ counts()[option.id] }}</small> }</button>
              }
            </div>
            <div class="devops-list" role="listbox" aria-label="Pull requests">
              @if (listError()) { <p class="devops-note" role="alert">{{ listError() }}</p> }
              @else if (prs() === null) { <ng-container [ngTemplateOutlet]="skeleton" /> }
              @for (pr of filtered(); track pr.id) {
                <button class="devops-pr" role="option" [attr.aria-selected]="activePr?.id === pr.id" [disabled]="!!busy" (click)="choose(pr)">
                  <span class="devops-avatar" [class.mine]="pr.mine" [style.--hue]="hue(pr.author)" aria-hidden="true">{{ initials(pr.author) }}</span>
                  <span class="devops-pr-body">
                    <span class="devops-pr-title"><b>{{ pr.id }}</b>{{ pr.title }}@if (pr.isDraft) { <small class="pr-draft">Draft</small> }</span>
                    <span class="devops-pr-author">{{ pr.author || 'Unknown author' }}@if (pr.mine) { <small class="pr-mine">You</small> }<span class="devops-pr-age"> · {{ age(pr.created) }}</span></span>
                    <span class="devops-pr-meta">{{ pr.source }} → {{ pr.target }}</span>
                  </span>
                </button>
              } @empty { @if (prs() !== null && !listError()) { <p class="devops-note">{{ query() || filter() !== 'all' ? 'No pull request matches.' : 'No open pull requests.' }}@if (filter() !== 'all') { <button type="button" class="devops-filter" (click)="setFilter('all')">Show all</button> }</p> } }
            </div>
            <p class="devops-footnote">Opening a PR checks out its branch and compares it with its target. Nothing is sent to DevOps without your confirmation.</p>
          }
        }
      </section>
    }
    <ng-template #skeleton>
      @for (row of skeletonRows; track row) {
        <div class="devops-pr devops-skeleton" aria-hidden="true"><span class="devops-avatar"></span><span class="devops-pr-body"><i [style.width.%]="row"></i><i style="width: 38%"></i><i style="width: 56%"></i></span></div>
      }
    </ng-template>
  `
})
export class DevOpsMenuComponent {
  @Input() api: DevOpsApi | undefined;
  readonly installCommand = (() => {const platform = (window as {rift?: {platform?: string}}).rift?.platform; return platform === 'win32' ? 'winget install -e --id Microsoft.AzureCLI' : platform === 'linux' ? 'https://aka.ms/installazurecli' : 'brew install azure-cli';})();
  @Input() activePr: DevOpsPullRequest | null = null;
  @Input() busy: string | null = null;
  @Output() readonly openPr = new EventEmitter<DevOpsPullRequest>();
  @Output() readonly exit = new EventEmitter<void>();
  @Output() readonly refresh = new EventEmitter<void>();

  private request = 0;
  readonly open = signal(false);
  readonly position = signal({top: 0, left: 0});
  readonly status = signal<DevOpsStatus | undefined>(undefined);
  readonly prs = signal<DevOpsPullRequest[] | null>(null);
  readonly listError = signal('');
  readonly query = signal('');
  readonly signingIn = signal(false);
  readonly message = computed(() => {const s = this.status(); return s && 'message' in s ? s.message : '';});
  readonly command = computed(() => {const s = this.status(); return s?.kind === 'signed-out' ? s.command : '';});
  readonly repoName = computed(() => {const s = this.status(); return s?.kind === 'ready' ? s.repository.repo : '';});
  readonly loading = signal(false);
  readonly skeletonRows = [82, 64, 74, 58];
  readonly filters: {id: PullRequestFilter; label: string}[] = [{id: 'all', label: 'All'}, {id: 'mine', label: 'Mine'}, {id: 'others', label: 'Others'}, {id: 'ready', label: 'Ready'}, {id: 'draft', label: 'Drafts'}];
  readonly filter = signal<PullRequestFilter>(savedFilter());
  private readonly searched = computed(() => {
    const q = this.query().trim().toLowerCase(), all = this.prs() ?? [];
    return q ? all.filter(pr => `${pr.id} ${pr.title} ${pr.source} ${pr.target} ${pr.author}`.toLowerCase().includes(q)) : all;
  });
  /** Counts follow the search text, so each chip shows what selecting it would list. */
  readonly counts = computed(() => {
    const counts: Record<PullRequestFilter, number> = {all: 0, mine: 0, others: 0, ready: 0, draft: 0};
    for (const pr of this.searched()) for (const {id} of this.filters) if (FILTERS[id](pr)) counts[id]++;
    return counts;
  });
  readonly filtered = computed(() => this.searched().filter(FILTERS[this.filter()]));

  setFilter(filter: PullRequestFilter): void {
    this.filter.set(filter);
    try {localStorage.setItem(FILTER_KEY, filter);} catch {/* The choice simply is not remembered. */}
  }

  toggle(event: MouseEvent): void {
    if (this.open()) {this.open.set(false); return;}
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect(), width = 440;
    this.position.set({top: rect.bottom + 6, left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))});
    this.open.set(true);
    void this.load();
  }

  async load(): Promise<void> {
    if (!this.api) {this.status.set({kind: 'error', message: 'Azure DevOps is not available in this build.'}); return;}
    // Reopening keeps the previous list on screen while it reloads; only a first load shows the skeleton.
    const request = ++this.request, cached = this.status()?.kind === 'ready' && this.prs() !== null;
    if (!cached) {this.status.set(undefined); this.prs.set(null);}
    this.listError.set(''); this.loading.set(true);
    try {
      const status = await this.api.status().catch(error => ({kind: 'error', message: error instanceof Error ? error.message : String(error)}) as DevOpsStatus);
      if (request !== this.request) return;
      this.status.set(status);
      if (status.kind !== 'ready') {this.prs.set(null); return;}
      const result = await this.api.pullRequests();
      if (request !== this.request) return;
      if (result.ok) this.prs.set(result.value); else {this.prs.set(null); this.listError.set(result.message); if (result.status) this.status.set(result.status);}
    } finally {if (request === this.request) this.loading.set(false);}
  }

  async signIn(): Promise<void> {
    if (!this.api) return;
    this.signingIn.set(true);
    try {const status = await this.api.login(); this.status.set(status); if (status.kind === 'ready') await this.load();}
    finally {this.signingIn.set(false);}
  }

  choose(pr: DevOpsPullRequest): void {
    this.open.set(false);
    this.openPr.emit(pr);
  }

  initials(name: string): string {
    const parts = name.replace(/\b(JEX|\(.*?\))\b/g, '').trim().split(/\s+/).filter(Boolean);
    return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  }
  /** Stable per-author colour. */
  hue(name: string): number {let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360; return h;}

  age(iso: string): string {
    const ms = Date.now() - Date.parse(iso);
    if (!Number.isFinite(ms)) return '';
    const days = Math.floor(ms / 86_400_000);
    return days >= 1 ? `${days}d ago` : `${Math.max(1, Math.floor(ms / 3_600_000))}h ago`;
  }
}
