# Agent-authored Context

Open **Context** beside the diff, or expand it for a larger reading view. Context is optional; ordinary code review works without analysis.

## Add sources → Analyse → results

1. In **Sources**, save background, reference links or native-authorized local files. A link alone is reference metadata, not retrieved page content. To retrieve supported Confluence or Azure DevOps work item/wiki content, explicitly **Fetch**; analysis never fetches URLs or authorizes connections. See [connection setup](REMOTE-CONTEXT-CONNECTIONS.md).
2. Check the compact **Provider** and **Model** controls, then select **Analyse** once. The last requested selection is remembered locally. Blank model means **CLI default — exact model unknown**; an alias records the requested alias, not a claimed resolved model. OpenCode uses `provider/model`. Model IDs are validated literal arguments, never shell text.
3. Read the **Briefing** for full branch/selected comparison intent, integration/data flow and review priorities. **This file** shows role, purpose, placement, watch points and ordered agent-authored flow steps with source citations and uncertainty. No separate scope-review checkbox, preview wizard or acceptance click is needed. Results display directly and are saved privately outside the checkout.
4. Separately opt in if the saved result should be included in future explicit Agent/Review prompts. Analyse and local saving never grant future-prompt inclusion.

**Analyse is consent** to send bounded current-comparison code and **all provided Context evidence** to the shown provider/model using the CLI's saved login. The adjacent disclosure describes account usage/possible charges and sequential batches. Advanced execution/evidence details are collapsed, not a setup requirement. Native preparation, exact input fingerprints, cancellation and revalidation still run internally before generation/persistence.

All provided evidence means saved background, every saved link (reference-only until fetched), cached retrieved bodies and readable native-granted local attachments. Unread, ungranted, partial, empty, unsupported or oversized attachments block analysis with an actionable reason; fix, consolidate or remove them in Sources. No provided attachment is silently dropped. Pasted paths grant no reads; pasted URLs grant no network access.

Opening Context, selecting a file/provider/model, mounting a workspace and adding/fetching sources never start a model or CLI capability probe. Only explicit Analyse starts generation. Code coverage, revision/preimage and omissions remain available in analysis details/results; no understanding is claimed for omitted files.

## Full changeset, bounded stages

All eligible changed files are sorted into sequential batches (at most 12 files and a conservative 70 KB encoded code budget), then validated summaries are combined two at a time. Synthesis now receives bounded excerpts of review priorities and each file's purpose, placement and first/last flow steps, not only a generic batch purpose. Excerpts retain citations and uncertainty; full per-file results retain every validated step. Every stage receives all provided source bodies, reference metadata and background. Synthesis cannot invent code citations: its citations must occur in the actual compact summaries it received. Summaries grant no new read authority.

The same selected provider/model is used for every stage; account usage may multiply across batches. The plan's exact call count is shown in collapsed analysis details after native preparation. There are no automatic paid retries. Failed/cancelled stages, source changes or comparison replacement cannot publish a late result into a different scope. A result whose local save fails remains visible as unsaved, without enabling future-prompt inclusion for that result.

This is **changeset understanding**, not a complete whole-repository analysis. Limits: 4,096 comparison paths, 1,024 eligible files, 32,000 UTF-8 bytes per code file, 8 MB global input, 24 evidence items, 60 KB per body and 120 KB evidence/background total (also a 140 KB encoded evidence ceiling). Unsupported/sensitive/generated/binary and oversized code files are listed as omissions. Unsafe/unreadable code stops preparation. Per-call input/generated semantic output remain 240/160 KB; combined saved Context is capped at 8 MB. Each CLI stage has a 120-second deadline, bounded output and one active generation. Flow arrays contain at most eight validated claims. Older saved context without flow arrays remains compatible and honestly reports no saved flow steps.

## Provider-managed permissions and runtime compatibility

Generation starts an independent CLI session; it never resumes or sends input to retained Agent/Review PTYs. CLI-owned login lookup remains intact. Rift never reads or copies token/OAuth caches and does not require a new API key.

The boundary is provider-managed read-only/plan controls, **not an OS sandbox or bundle-only guarantee**. Additional repository reads and trusted managed settings/hooks/plugins may apply. Rift never auto-approves writes/escalations. CLI-owned session/cache writes outside the checkout may occur.

Claude is no longer restricted to exact reviewed patch releases. On each explicit analysis, before sending code, Rift pins the native-selected executable target/identity and runs bounded, cancellable, empty-input `--version` (4 KB output) and `--help` (64 KB output) probes with at most five seconds per probe within the overall deadline. It requires a well-formed Claude Code version identity and advertised required execution/permission capabilities. Missing capabilities identify the detected version and missing flags; no code is sent. Executable identity is checked after probes and immediately before generation; results are not cached. Version strings alone are not executable attestation. Codex 0.175.0 and OpenCode 2.5.0 compatibility/policy paths remain unchanged.

Claude execution retains `--safe-mode`, print mode, `--permission-mode plan`, `--permission-prompts none`, the `Read,Glob,Grep` tool ceiling, explicit command/write/agent/MCP/web denials, empty strict MCP configuration, `disableAllHooks: true`, empty setting sources, disabled slash commands and no session persistence. The documented hidden `--max-turns 8` remains an additional limit; it is not required to appear in help (native timeout/output bounds remain independent). Official flags/policy references:

- [Claude CLI reference](https://code.claude.com/docs/en/cli-reference): plan, denied unattended approvals, tool registration, strict MCP, safe mode and settings sources. The docs explicitly note that help omits some supported flags.
- [Settings precedence](https://code.claude.com/docs/en/settings) and [published settings schema](https://json.schemastore.org/claude-code-settings.json): `disableAllHooks` boolean and managed policy precedence. Disabling ordinary settings cannot override managed policy.
- Development checked the official npm Linux x64 **2.1.337** binary's actual no-model help: required visible capabilities are present; `--max-turns` is hidden. No owner login/model request was used.

## Saved context and verification boundary

Saved context is repository/comparison scoped. Unverified freshness is labelled outdated, not newly generated. Previously included saved context hydrates independently of opening Context; pending/failed loads block context-bearing requests rather than silently omitting saved evidence. Explicit continue-without-context recovery does not submit a request.

Generated claims are not proof of semantic correctness, complete callers, coverage or business intent. Follow citations and uncertainty. Automated checks use synthetic repositories, harmless executable fixtures and the actual App through browser RPC—not a paid model, owner authentication or native macOS/Windows acceptance.
