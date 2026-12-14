# Agent-authored Context

Open **Context** beside the diff, or expand it for a larger reading view. Context is optional; ordinary code review works without analysis.

## Add sources → Analyse → results

1. In **Sources**, save background, reference links or native-authorized local files. A link alone is reference metadata, not retrieved page content. To retrieve supported Confluence or Azure DevOps work item/wiki content, explicitly **Fetch**; analysis never fetches URLs or authorizes connections. See [connection setup](REMOTE-CONTEXT-CONNECTIONS.md).
2. Check the compact **Provider** and **Model** controls, then select **Analyse** once. The last requested selection is remembered locally. Blank model means **CLI default — exact model unknown**; an alias records the requested alias, not a claimed resolved model. OpenCode uses `provider/model`. Model IDs are validated literal arguments, never shell text.
3. Read the **Briefing** for full branch/selected comparison intent, integration/data flow and review priorities. **This file** shows role, purpose, placement, watch points and ordered agent-authored flow steps with source citations and uncertainty. No separate scope-review checkbox, preview wizard or acceptance click is needed. Results display directly and are saved privately outside the checkout.
4. Separately opt in if the saved result should be included in future explicit Agent/Review prompts. Analyse and local saving never grant future-prompt inclusion.

**Analyse is consent** to send bounded current-comparison code and **all provided Context evidence** to the shown provider/model using the CLI's saved login. The adjacent disclosure describes account usage/possible charges: one general call and later focused file calls. Advanced execution/evidence details are collapsed, not a setup requirement. Native preparation, exact input fingerprints, cancellation and revalidation still run internally before generation/persistence.

All provided evidence means saved background, every saved link (reference-only until fetched), cached retrieved bodies and readable native-granted local attachments. Unread, ungranted, partial, empty, unsupported or oversized attachments block analysis with an actionable reason; fix, consolidate or remove them in Sources. No provided attachment is silently dropped. Pasted paths grant no reads; pasted URLs grant no network access.

Use **Analyse** to create the branch briefing. Once the briefing is saved, Rift explains eligible changed files in the background and shows the count beside the briefing. Codex processes one file at a time. If Codex reaches a provider limit, Rift pauses and keeps the briefing and completed file explanations. Select **Resume file explanations** in Context after the limit resets.

## Markdown briefing and file cache

Analyse makes **one purposeful CLI call** for a Markdown branch/comparison briefing, not an exhaustive per-file catalogue. The prompt includes native comparison inventory/provenance and **all provided Context**; it does not force code batches or summary/synthesis calls. The agent can use its existing read-only tools to inspect the native captured comparison as needed and must report actual inspection scope and limitations. Main materializes bounded captured end/preimage/working-tree bytes in an owned private temporary directory, allowing Read tools to inspect exact pinned versions without executing Git or confusing dirty working-tree bytes with a fixed commit. Only the focused target is materialized for a file call. Original repository reads are contextual, not a substitute for the pinned comparison. Temporary snapshots are removed after the owned CLI stops.

The actual provider Markdown is saved as a private `.md` in main-owned application user data, outside the checkout; the path is shown in Briefing. It is labelled **generated, not independently verified**. The Markdown renderer escapes HTML and renders links/images as inert text; comparison-reference buttons and structured citations use existing authorized workspace navigation, never arbitrary protocols. JSON metadata and the content-addressed Markdown use bounded, serialized publication and rollback; a missing/nonprivate Markdown file is a load error, not an empty context.

**This file** requests the selected eligible file, the current briefing and supplied Context. **Recreate explanation** starts a fresh request with the current file and sources. **Refresh analysis** writes a new briefing from the current comparison and supplied Context, then explains its changed files again. It returns cited what/purpose/placement/flows/watch points. A single outer Markdown JSON fence is accepted before JSON parsing; surrounding prose, multiple wrappers, unsupported shapes and invented/out-of-range citations still fail. Last-good saved context survives failures. File caches are bound to comparison/code/source fingerprints, provider and requested model; matching results require no paid call. New generation never silently opts into future prompt inclusion. There are no automatic paid retries.

Limits remain: 4,096 comparison paths, 1,024 eligible files, 32,000 UTF-8 bytes per code file, 8 MB captured code, 24 evidence items, 60 KB per body and 120 KB evidence/background total (also a 140 KB encoded evidence ceiling). Unsupported/sensitive/generated/binary and oversized code files are explicit inventory omissions. Unsafe/unreadable code stops preparation. Single-call input is bounded at 240 KB; general Markdown at 120 KB; structured file output at 160 KB; saved Context at 8 MB. If all provided evidence cannot fit, analysis blocks with remediation rather than dropping it.

The default provider-response deadline is ten minutes (finite, at most fifteen minutes when configured natively), independent of the short compatibility probes. Cancel stops owned work. Progress reports one briefing/focused call followed by checked local saving, elapsed time and real bounded lifecycle events—not batches, tokens or invented tool activity. Older structured saved context remains readable; loading it never starts analysis or grants future inclusion.

## Provider-managed permissions and runtime compatibility

Generation starts an independent CLI session; it never resumes or sends input to retained Agent/Review PTYs. CLI-owned login lookup remains intact. Rift never reads or copies token/OAuth caches and does not require a new API key.

The boundary is provider-managed read-only/plan controls, **not an OS sandbox or bundle-only guarantee**. Additional repository reads and trusted managed settings/hooks/plugins may apply. Rift never auto-approves writes/escalations. CLI-owned session/cache writes outside the checkout may occur.

Claude is no longer restricted to exact reviewed patch releases. On each explicit analysis, before sending code, Rift pins the native-selected executable target/identity and runs bounded, cancellable, empty-input `--version` (4 KB output) and `--help` (64 KB output) probes with at most five seconds per probe separately from the provider-response deadline. It requires a well-formed Claude Code version identity and advertised required execution/permission capabilities. Missing capabilities identify the detected version and missing flags; no code is sent. Executable identity is checked after probes and immediately before generation; results are not cached. Version strings alone are not executable attestation. Codex 0.175.0 and OpenCode 2.5.0 compatibility/policy paths remain unchanged.

Claude execution retains `--safe-mode`, print mode, `--permission-mode plan`, `--permission-prompts none`, the `Read,Glob,Grep` tool ceiling, explicit command/write/agent/MCP/web denials, empty strict MCP configuration, `disableAllHooks: true`, empty setting sources, disabled slash commands and no session persistence. The documented hidden `--max-turns 8` remains an additional limit; it is not required to appear in help (native timeout/output bounds remain independent). Official flags/policy references:

- [Claude CLI reference](https://code.claude.com/docs/en/cli-reference): plan, denied unattended approvals, tool registration, strict MCP, safe mode and settings sources. The docs explicitly note that help omits some supported flags.
- [Settings precedence](https://code.claude.com/docs/en/settings) and [published settings schema](https://json.schemastore.org/claude-code-settings.json): `disableAllHooks` boolean and managed policy precedence. Disabling ordinary settings cannot override managed policy.
- Development checked the official npm Linux x64 **2.1.337** binary's actual no-model help: required visible capabilities are present; `--max-turns` is hidden. No owner login/model request was used.

## Saved context and verification boundary

Saved context is repository/comparison scoped. Unverified freshness is labelled outdated, not newly generated. Previously included saved context hydrates independently of opening Context; pending/failed loads block context-bearing requests rather than silently omitting saved evidence. Explicit continue-without-context recovery does not submit a request.

Generated claims are not proof of semantic correctness, complete callers, coverage or business intent. Follow citations and uncertainty. Automated checks use synthetic repositories, harmless executable fixtures and the actual App through browser RPC—not a paid model, owner authentication or native macOS/Windows acceptance.
