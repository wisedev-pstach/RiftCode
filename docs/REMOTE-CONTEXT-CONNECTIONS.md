# Remote Context connections

Rift's main-process broker retrieves documents independently of Claude Code, Codex and OpenCode. Fetch does not launch an LLM, create a provider conversation, or alter retained Agent/Review terminals. A retrieved snapshot can subsequently be explicitly included for any of those three destination providers. Provider subscription authorization is not MCP-service authorization.

## Import and consent

Use the native config picker to select one existing file. Rift does not crawl home directories, project entries, provider token caches, or other configuration files, and never modifies the selected config.

| Provider | Supported selected configuration |
| --- | --- |
| Claude Code | JSON/JSONC top-level `mcpServers` (select project `.mcp.json` explicitly) with `command`, `args`, `env`, `cwd`, or HTTPS `url`/`headers` |
| Codex | TOML top-level `mcp_servers`, `command`/`args`/`env`/`cwd`, HTTPS `url`/`http_headers`, and `bearer_token_env_var` from the main process environment |
| OpenCode | JSONC `mcp.servers` (V2) or `mcp` (V1), `type: local` command arrays / `environment`, or `type: remote` HTTPS URL / headers |

Disabled entries are skipped. Imports are bounded to a regular, non-symlink file of at most 1 MiB and 64 server definitions. Project nesting is not automatically traversed. Dynamic includes, arbitrary config evaluation, dotenv loading and provider-specific template expansion are not implemented; use a reviewed static configuration. Codex's separate `env_vars` and `env_http_headers` forwarding are not implemented. No provider OAuth cache is read or translated.

Import only saves private connection metadata and a fingerprint; it does not initialize a server or fetch a page. Describe/load is local-only. Connect requires native startup approval before spawning the selected executable or contacting HTTPS. A config or resolved bearer-environment value change invalidates its fingerprint: reimport and approve again. Connection labels are intentionally generic because config keys, executable arguments and environment can contain secrets. A trusted stdio MCP server is executable code; read-tool gating is not an operating-system sandbox. Review the selected config yourself before approval, particularly package-runner commands that can install code.

## Retrieval and restrictions

Paste a supported HTTPS source link, select the connection, explicitly Connect and Fetch. Supported source families are Confluence numeric page URLs, Azure DevOps work-item edit URLs and wiki page-ID/pagePath URLs. Azure DevOps PR/Git/review/comment tools are never dispatched. Confluence short links are unsupported: use the full numeric page URL; Rift does not resolve redirects to infer an identity.

The broker initializes MCP with the pinned official client SDK, negotiates protocol compatibility, discovers bounded schema-bearing tools and generates a closed read plan. It never accepts a tool name, action, executable, arbitrary API path, or arguments from page content. Tool annotations such as `readOnlyHint` and read-looking names alone do not authorize execution. Unknown schemas or required arguments, compositions and unsupported server families fail closed as `unsupported`, not successful placeholder documents.

Implemented contracts:

- Atlassian `getAccessibleAtlassianResources` resolves the source origin to a unique returned site/cloud ID before `getConfluencePage` (`cloudId`, `pageId`, `contentFormat: markdown`) or `getConfluenceContent` (`cloudId`, `content_id`, `content_format: markdown`, `detail: full`). Actual discovery must match the implemented schema. An origin pasted in a source URL is not itself an approved cloud ID. V2 deferred `discover`/generic `executeRead` are not enabled. Third-party Confluence server contracts require a separately implemented site-bound adapter.
- Azure `wit_work_item` only with `action: get`, project and numeric ID. Wiki only uses `get_page_content` with the original validated URL when the local schema advertises that action, otherwise the exact schema-validated `get_page` argument shape. Metadata without a body is rejected. A remote MCP endpoint must explicitly bind the organization (`https://mcp.dev.azure.com/ORG`); a recognized official local `npx @azure-devops/mcp[@VERSION] ORG` configuration binds its positional organization. Cross-org requests are rejected before dispatch. Unknown local wrappers should use the Azure CLI fallback rather than guessing their organization.

Transport is stdio or Streamable HTTP, including JSON and SSE response bodies/session initialization and DELETE cleanup. Legacy standalone HTTP+SSE endpoints are not implemented; use the server's Streamable HTTP endpoint. Production endpoints require HTTPS, no userinfo, query, fragment or redirects. Main-only fixture injection rewrites approved HTTPS requests to harmless loopback servers in tests; no IPC exposes that injection.

Returned text is untrusted DATA. The broker does not execute it, follow embedded links, download resources, render remote images, or obey page instructions. It normalizes actual body/title/version, checks identity/origin when returned, and strips HTML execution/image markup. Microsoft's official randomized untrusted-content envelope is recognized as data framing. Plain wiki Markdown can supply a heading-derived title; unavailable titles are explicitly labeled Untitled, unavailable versions remain null. Bodies are bounded to 256 KiB at a valid UTF-8 boundary and report `partial` on truncation. Successful fetch time, stale/error retention and explicit inclusion are owned by the service/cache layer.

## Browser authorization

Authorize is explicit and separately confirmed. The broker uses actual SDK `auth()` methods, public-client dynamic registration where supported, PKCE S256, an unpredictable state and a temporary `127.0.0.1` callback listener. Invalid/duplicate state/code parameters are rejected. The listener and verifier are disposed on completion/cancellation. Rift does not start provider login commands, scrape provider credential caches or reuse undocumented provider OAuth sessions.

Rift-owned registrations/tokens stay in main and are persisted only through the injected Electron `safeStorage` encryption boundary in private mode-0600 files outside the checkout. When secure storage is unavailable, the native consent explicitly says **session-only** and credentials are not persisted. The embedding native adapter must treat insecure storage backends (for example Linux `basic_text`) as unavailable, not merely check whether an encryption API exists. Forget removes this connection's Rift-owned token file; it does not log out or delete provider/server credentials.

Discovery/token traffic is restricted to the MCP origin; `https://auth.atlassian.com` is additionally recognized for `https://mcp.atlassian.com`. Other cross-origin authorization issuers are unsupported rather than accepted from arbitrary metadata. Browser targets must also match this fixed boundary. There is no universal Entra DCR/pre-registered-client setup: Microsoft remote MCP may require a custom app registration that this broker does not implement. Use the approved local official server or Azure CLI read fallback in that case. Expired tokens require explicit Authorize again; Connect/Fetch do not silently launch browser authorization.

## Azure CLI fallback

Add Azure CLI, explicitly Connect and approve reuse of the existing login. The broker never runs `az login`. If necessary install/sign in through the official Azure CLI yourself outside Rift.

The broker resolves a native executable on absolute PATH entries and runs this fixed argv with `shell: false`:

```
az account get-access-token --resource 499b84ac-1321-427f-aa17-267ca6975798 --output json --only-show-errors
```

Only the token stays in main; stdout/stderr/argv/environment and credentials do not become renderer diagnostics. Fetch constructs GET-only Azure DevOps REST 7.1 work-item or wiki endpoints under `https://dev.azure.com/ORG/PROJECT/_apis/`, with `includeContent=true` for wiki. Redirects, arbitrary endpoints, attachments and writes are prohibited. Token stdout/stderr and HTTP bodies have independent byte limits. This implementation requires a directly executable CLI; shell/batch-wrapper-only Windows installations need native acceptance and may report unavailable rather than enabling a shell.

## Bounds and lifecycle

One driver operation is admitted at a time; connection registry 64; operation deadline 60 seconds; individual MCP requests 15 seconds; tool catalog 100 entries/eight pages; 256 transport messages/2 MiB cumulative per session; HTTP or single stdio message 1 MiB; stderr 64 KiB. Oversized output is rejected or body truncation is explicitly partial. Session budgets may require a reconnect after repeated refreshes.

Scope/cancellation fences surround async native callbacks, startup, discovery, calls and publication. Cancellation closes owned MCP processes/transports, not Agent/Review PTYs. A completed Connect does not retain its expired operation deadline. Disposal closes owned transports even after the workspace becomes stale. Stale metadata publication compensates only if the on-disk bytes still equal that operation's own payload.

## Verification and limitations

Focused tests use real spawned JSON-RPC fixture processes and real loopback HTTP servers, not a model-authored retrieval answer. They cover three config formats, fingerprint reapproval, actual initialize/list/call, paginated stdio catalog, JSON/SSE HTTP responses and session termination, state/PKCE authorization with a harmless token endpoint, encrypted credential round-trip through an AES test boundary, session-only mode, exact read calls, site/org gates, body/title/version normalization, cancellation after dispatch/process exit, stale publication and completed-operation deadline regression. Fixtures use invented accounts/content only. Test encryption proves the driver boundary, **not native OS safeStorage behavior**.

Authenticated owner Confluence/ADO server compatibility, real browser/account authorization, native OS secure storage and Azure CLI installation, and packaged/native UI acceptance remain unverified here. Tool schema drift intentionally produces unsupported; an advertised name alone does not establish compatibility. No private account request or real login was made.

Official references consulted:

- [Atlassian supported tools](https://developer.atlassian.com/cloud/rovo-mcp/guides/supported-tools/)
- [Microsoft remote MCP setup, filters and auth limitations](https://learn.microsoft.com/en-us/azure/devops/mcp-server/remote-mcp-server?view=azure-devops)
- [Official local Azure toolset](https://github.com/microsoft/azure-devops-mcp/blob/main/docs/TOOLSET.md)
- [Actual local work-item schemas](https://github.com/microsoft/azure-devops-mcp/blob/main/src/tools/work-items.ts)
- [Actual local wiki schemas and content retrieval](https://github.com/microsoft/azure-devops-mcp/blob/main/src/tools/wiki.ts)
- [Microsoft response data framing](https://github.com/microsoft/azure-devops-mcp/blob/main/src/shared/content-safety.ts)
- SDK 2.4.0 installed declaration/implementation files were consulted for `auth`, OAuthClientProvider, stdio limits, StreamableHTTPClientTransport, callTool and listTools; no invented provider CLI tool-call commands are used.
