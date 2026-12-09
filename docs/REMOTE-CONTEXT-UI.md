# Remote Context UI

Context remains optional. Empty context, manual text, arbitrary reference links and local references still use the existing saved manual draft flow. Fetching does not overwrite or expand the 40,000-character manual background field.

## Explicit retrieval and setup

In **Context → Sources**, paste a supported Confluence page or Azure DevOps work-item/wiki link, select a connection and choose **Fetch source**. Saved manual reference rows also offer **Fetch this link**, which explicitly fetches that link using the selected connection. Unsupported links remain valid manual references; main owns supported-link validation. Azure DevOps PR retrieval is excluded.

**Connection setup** offers imports from **Claude Code, Codex and OpenCode**, a manual credential-free HTTPS MCP endpoint and the Azure CLI fallback. Import, Connect and Authorize call the optional native `remoteContext` namespace, not `runAgent` or the retained terminal. Import selects metadata; Connect can start trusted configured server code/contact the server; Authorize explicitly requests the native authorization flow. The UI never reads or edits provider credentials, accepts a PAT, auto-runs login, or assumes a provider OAuth cache can be reused by a separate client. Azure CLI login is an explicit action in the user's own terminal. The native broker determines actual endpoint/schema/auth support; native errors remain visible.

Only the owned saved-cache `load` runs on mounting or repository/comparison changes. There is no remote Fetch, Connect, Authorize or provider turn on mount. Older bridges without the optional API keep the manual flow working and explain that retrieval is unavailable.

## Source state and use

- Retrieved title, inert source URL, version, successful fetch time, redacted connection provenance, partial marker and full returned body are shown as Angular text interpolation. There is no HTML/Markdown renderer, active link or remote-image loader.
- One retained remote component owns the snapshot list across Sources, Briefing, This file and dock/full layouts. This file calls these workspace-level available sources, not inferred file relevance.
- **Include in future agent/review requests (all providers)** defaults to the snapshot's native saved value (new snapshots are excluded). A checkbox change remains visibly at the old value until native `setIncluded` succeeds. Failure preserves the old consent and displays the error.
- `workspaceContextSection`, `withWorkspaceContext` and `terminalReviewContext` use the same included snapshot body and provenance without rewriting/truncating the body, duplicating it into manual details, or changing the existing large-review private-file handoff. Excluded/foreign-scope sources are omitted. Native CLI input is not auto-filled/submitted on Fetch, include, view or layout actions.
- A failed Refresh preserves the old body, inclusion and original successful timestamp with an explicit stale/error warning. Removal deletes only the app's cached source after native success, not manual references or the server page, and future explicit prompts no longer include it.
- Pending or failed cache load cannot silently omit previously included content. App-owned explicit prompt actions are gated, Review is inert with a visible reason/recovery control, and Context offers retry or an explicit comparison-local-only choice. The latter does not revoke persisted inclusion; Reload restores saved sources. Ordinary interactive CLI input is not intercepted as an app-owned request.
- Repository/comparison generations, per-channel request IDs, native scope matching and cancellation fence late success/error responses. Private setup drafts, source bodies and source errors reset on key changes. Existing manual Save/Cancel/Clear-session generation fences are unchanged.

## Isolated verification

Use existing private dependency overlay; do not reinstall dependencies during concurrent work.

```sh
node_modules/.bin/ngc -p tests/remote-context-harness/tsconfig.json --noEmit
node_modules/.bin/tsx --test tests/remote-context-prompts.test.ts tests/context-draft-lifecycle.test.ts
RIFT_REMOTE_BUILD_DIR="$TMPDIR/rift-remote-ui" node_modules/.bin/vite build --config tests/remote-context-harness/vite.config.ts
CHROMIUM_EXECUTABLE=/path/to/chrome RIFT_REMOTE_BUILD_DIR="$TMPDIR/rift-remote-ui" RIFT_REMOTE_EVIDENCE_DIR=/path/to/evidence node_modules/.bin/playwright test --config tests/remote-context-harness/playwright.config.ts
```

The harness builds the actual production App/components using the existing template-inlining convention, with an owned strict loopback preview on port 4181. Screenshots persist at 940/1440 in light/dark, compact/full, with a synthetic-boundary label. JSON test results are retained separately from Playwright's cleaned result subdirectory.

The remote fixture is **synthetic renderer DTO data**, not remote MCP transport or authenticated owner-account evidence. The three-provider browser flows start two real harmless POSIX PTYs via production `TerminalService`, preserve exact xterm objects/session IDs through Fetch/include/layout, submit the full explicit review through production `submitReview`, verify input reaches the harmless process, then remove cached content and verify the next explicit request omits it. This is browser RPC and native POSIX transport proof, **not Electron IPC, an authenticated model's semantic acceptance, Windows ConPTY, or owner Confluence/DevOps verification**. Native broker/MCP integration and account acceptance are separate gates owned by the backend/integration workers.
