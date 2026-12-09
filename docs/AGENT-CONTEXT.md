# Agent-authored Context

Open **Context** beside the diff, or expand it for a larger reading view. Context is optional: you can keep reviewing without sources or AI analysis.

## Understand a change

1. In **Sources**, add background, reference links or local files. A link by itself is a reference, not retrieved page content.
2. To retrieve a supported Confluence page or Azure DevOps work item/wiki page, import the chosen CLI's MCP settings or set up a connection, then explicitly **Fetch**. Azure DevOps pull requests are not fetched. See [connection setup and supported formats](REMOTE-CONTEXT-CONNECTIONS.md).
3. Choose AI analysis and a provider. Review the native inventory of code, revision/preimage, skipped files and selected cached source bodies before consenting.
4. Read the generated preview, then **Accept** it. Briefing explains purpose and review priorities; This file explains the selected file's role, purpose and watch points, with citations and uncertainty. Role icons and labelled accents distinguish contracts, tests, services and other areas.
5. Separately enable inclusion if you want the accepted result in future explicit Agent/Review requests. Previewing or accepting is not permission to submit it automatically.

Opening Context, changing tabs and selecting files do not start a model. Fetching a source does not automatically send it to a provider. Selecting cached sources for a particular analysis is separate from their inclusion in later requests.

## Provider and permission boundary

Generation uses an independently started Claude Code, Codex or OpenCode CLI session and that CLI's ordinary saved-login lookup. Rift does not copy provider credential caches or require a new API key for this flow. It does not resume or send input into your retained Agent/Review terminals.

The consent screen describes **provider-managed read-only/permission controls**, not a strict operating-system sandbox or a guarantee that only the supplied text can be read. Additional repository reads/tools and trusted managed settings may apply. Rift does not automatically approve write/escalation requests. Provider usage can count against your account or incur your provider's normal charges.

The adapter checks the CLI release before sending the bundle. Currently reviewed releases are Claude Code **2.1.339/2.1.340**, Codex **0.175.0**, and OpenCode **2.5.0**. Other releases fail with an explicit compatibility error rather than falling back to weaker controls. A detected executable is not proof of a valid login or account readiness.

## Saved and unavailable context

Accepted context is stored privately outside the checkout, scoped to the repository and comparison. Saved freshness that cannot be verified is labelled unverified/outdated, not newly generated. Refresh failures retain the last accepted content. A changed comparison or cancelled operation cannot publish a late result into a different scope.

Previously included saved context loads independently of opening the panel. A pending or failed load blocks a context-bearing request instead of silently omitting it. You can explicitly continue without saved agent context; this does not submit a request by itself.

Generated claims are model output, not proof of semantic callers, complete test coverage or business intent. Follow citations and check uncertainty. Files omitted from Rift's bounded analysis bundle remain in Changes and in review counts.

## Verification boundary

Automated development checks use synthetic repositories, local MCP servers and harmless CLI fixtures. They prove transport, permission configuration, state, persistence and prompt delivery—not the quality of a live model's interpretation, successful authentication to an owner's Confluence/DevOps, or native macOS/Windows execution. Those remain owner-side acceptance checks.
