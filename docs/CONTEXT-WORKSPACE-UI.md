# Context workspace UI

## Delivered surface

The actual App mounts one retained `rift-context-workspace` when the optional native Context bridge exists. The topbar Context action and one new upright Context rail entry open it. Existing Notes / Agent / Review lettering, ordering and writing modes are retained. Older bridges still open the original project-context dialog.

The right dock defaults to 360px, with pointer and keyboard resize (280–560px preference, capped by available width). Changes keeps at least 190px and code at least 320px at the tested desktop widths. Notes temporarily yields its drawer while Context is visible; its state is retained. Expanded Context uses the main workspace width and makes the underlying code and terminal hosts hidden/inert, without destroying or reparenting them. Agent bottom-dock preference remains separate. View code returns to the compact dock through App's existing native guarded source navigation and does not mark files reviewed. The source breadcrumb correctly says From Context.

Briefing includes saved manual background and a changed-file guide even without features/specs. This file starts with four short rows: What, Purpose, Placement, Watch for. Provenance, linked work, designed chains, static references and heuristic reasons use disclosures. Documents are deliberately rendered as plain text, including Markdown, with cited-line metadata. Designed chains use a bounded data list, not Mermaid/HTML execution; no rich rendering promise is made.

## Generic Sources and migration

Background, any link string, file/folder references, or no context are all valid. URL references have an explicit Copy action and are never navigated/fetched. Saved resources remain references, not read grants. Native pickers can explicitly grant local reads; supported readable, unsupported/reference-only and unavailable sources are distinct. Read permission can be revoked separately from a saved manual prompt reference. Picking adds a draft resource; only Save applies it to existing context prompts. Paste image and clipboard image-file paste remain available, with existing attachment APIs.

App continues to own the existing details/links/resources drafts and `saveWorkspaceContext` session-v4 pathway, including existing limits. Closing or changing dock/full mode preserves drafts. Cancel edits restores current saved data. Persistence failure rolls back the saved in-memory context, leaves drafts intact and reports failure. Repository/branch/comparison changes reset drafts and discard stale async source/file/document/image responses. The existing editor is also reachable from Sources and shares the same drafts. Inferred analysis is never silently added to provider prompts.

Native discovery does not receive renderer roots/manual resource paths. The key containing repository and comparison fields is only a renderer fence. Requests carry unique per-generation IDs and the native-issued opaque scope. Superseded channels cancel only their own request IDs. Stale authority prompts Refresh; Refresh rediscovers before issuing scoped requests.

## Isolated verification

Run from this checkout without reinstalling the shared read-only dependencies:

```sh
node_modules/.bin/ngc -p src/renderer/tsconfig.app.json --noEmit
node_modules/.bin/vite build --config tests/context-harness/vite.config.ts
node_modules/.bin/playwright test --config tests/context-harness/playwright.config.ts
```

The owned harness builds the **actual App**, not an HTML prototype. Its portable default output is `test-results/context-build`; `RIFT_CONTEXT_BUILD_DIR` and `RIFT_CONTEXT_EVIDENCE_DIR` can redirect build/evidence into an owned scratch location. It serves only loopback port 4177 and uses Playwright's installed browser, or an explicit `CHROMIUM_EXECUTABLE`. Its template-inlining behavior follows the canonical renderer build. A harness-only observer records actual xterm objects immediately after terminal `open`; production terminal source is not modified. `npm run test:ui` runs the canonical browser suite followed by this isolated Context suite; `npm run test:context-ui` runs only the latter.

Evidence is under `/opt/data/output/riftcode/context-workspace/ui/`:

- `red.log`: missing Context rail/surface before implementation.
- `red-save.log`: Save incorrectly reporting success after persistence failure.
- `red-layout.log`: expanded right bounds / light surface failure.
- `red-root-image.log`: late pasted image entering a replacement repository.
- `red-escape.log`: Escape/focus regression; fixed by integrating with the existing Escape listener and fencing/defering focus restoration.
- `ngc.log`, `renderer-build.log`: strict renderer compile and isolated renderer build. Existing Vite chunk-size and Node module-register warnings are not suppressed.
- `green.log`: final source run completed the first 22 cases successfully but the outer 600-second tool deadline interrupted the process before its final case/report. `green-comparison.log` independently passes that remaining comparison case against the same renderer build. `gate-summary.json` deduplicates these into 23 completed passing cases; this is **not** described as one uninterrupted 23-case run.
- Dark/light 940/1024/1440 × 900 compact/full screenshots, plus Sources at 600px height. Browser assertions cover meaningful code/dock widths, expanded right bounds, button center hit targets, keyboard resize, Escape/focus return, upright rails, no external requests and no page errors in that matrix.
- `native-service-specs-{false,true}.png`: actual native Context service reading synthetic scratch source/docs, exposed through browser RPC (not Electron IPC).
- `source-sha256.txt` and `screenshots-sha256.txt`: exact evidence pins.

The focused cases also cover empty/text-only/link-only/file-only manual context, mixed drafts, session-v4 save/reload and legacy fallback, unsupported PDF reference handling, permission revocation, safe document text, source navigation without marking reviewed, selected-file/repository/comparison/feature late results, stale authority and Refresh, and no permanent loading state after invalidation.

### Terminal identity proof

The test starts two harmless raw-stdin recorder programs through the **production TerminalService and node-pty**, one Agent slot and one Review slot. It records exact real session IDs and PIDs in `REAL_PTY_RETENTION` in the green log, verifies the exact xterm objects and hosts survive repeated compact/full/close/reopen transitions, verifies both native IDs remain identical, and observes no input/start/stop delta during those transitions. No installed AI provider is launched. Fixture processes are reset and scratch directories removed in `finally`.

## Remaining owner gates / limits

This slice does not claim Electron-window/preload IPC end-to-end browser execution, native Mac/Windows terminal behavior, authenticated providers, semantic call graphs, rich Markdown/SVG diagrams, or external URL extraction. Main/preload/IPC security and native reader tests belong to their owners. Canonical full regression/build/package, independent source/security review and native-platform owner acceptance remain parent gates; they were intentionally not run here. No commits, push, PR merge, release, external deployment or schedules were created.
