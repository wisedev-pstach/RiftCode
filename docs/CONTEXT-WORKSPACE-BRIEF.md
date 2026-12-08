# Context workspace — implementation brief

## Requested scope

Port the useful **local Context workspace** from the user-provided `Rift4thewin.zip`, adapting its density and styling to current Rift. Start from latest `main` (`e1561430f523cfefccc608dbe977bc6105ee25a2`, 0.8.3 with merged Explorer/Review fixes), on separate `feat/context-workspace`; candidate version 0.8.4. The software-factory PR remains separate.

The archive is a reference implementation, not permission to execute bundled binaries, import unrelated integrations, or copy private repository content into fixtures. Its safe-extracted text sources and hashes remain server-local under `/opt/data/output/riftcode/context-workspace/reference/`.

## Generic context is the primary model

The user's clarification is authoritative: context can be pasted text, a link to Azure DevOps/Confluence/another site, files or folders on disk, or **nothing**. None is a valid first-class state, not a setup failure. Do not design a required feature ID, FER folder, spec document or external account into the entry path.

Use a generic Sources model and preserve the existing saved details/links/resources. A source can remain an attached reference even when its contents are not imported; expose this honestly (reference-only, locally readable, unsupported content, unavailable/permission needed) rather than inventing a briefing from a URL or filename. Local document/spec/architecture adapters may enrich supported sources, but they must not own the product schema or exclude ordinary projects. Links must work as references independently of optional provider-specific fetching/authentication. Azure/Confluence connectors and paid AI explanations remain deferred, not prerequisites. Do not fetch links, run tools, scan unrelated directories or send contents to a model merely because a user attaches context. Explicit use/insertion must preserve its selected sources and existing consent boundaries.

The compact dock should prioritize a concise generic context summary and current-file relevance, with Sources accessible and an empty-context path that still permits ordinary review. Full-size mode exposes the same data and editing, not a different source system. No silent migration, duplication or loss of the user's saved manual context is acceptable.

## This slice

- Add a proper Context workspace with **Briefing** and **This file** views: feature/source selection, clear role/purpose/design links for a selected file, planned story/task/requirement associations, designed chain/reference information, navigable source documents and an ordered review guide.
- Explain what a file does, which feature/story it serves, where it fits and what to inspect. Do not merely repeat a task title. Every derived claim must retain its source and confidence/limitations.
- Distinguish unlinked/unavailable analysis from a proven absence of specification or tests. Scores are explainable review heuristics, not verified defects, semantic call graphs or model-generated truth.
- Keep counts deduplicated and large groups usefully split by architecture layer. Navigation must open the actual current guarded source/diff, never create misleading Notes or silently mark reviewed.
- **Dock beside code** in a compact, resizable right pane, or **expand into the main workspace** for reading. Docked mode prioritizes a short summary, current-file links and navigation; detailed documents/chains/reasons use progressive disclosure rather than stacked dense cards. Preserve the compact upright rail and current visual language.
- Keep one retained component and stable state across dock/expand/close; navigation must not start, stop or submit to providers. Existing Agent/Review PTYs, Notes, docking and source-reference guards must remain intact. Changes stays flat; Explorer retains its minimal folder indicators and merged left checkboxes.
- Gradually replace the existing context dialog without losing saved details, links, resources, drafts, comparison scoping, or Enter-free insertion. Migrate entry points to the new surface deliberately; retain an accessible legacy editing path during transition until replacement editing is exercised end to end.

## Deferred

Azure DevOps PR loading/posting, credential storage, Confluence network access, new AI explanation calls and a new Conversation workspace are **not part of this slice**. No automatic model calls, network fetches, service startup, shell hooks or repository builds during context loading/indexing. Do not include nonfunctional integration buttons as substitutes for implemented behavior.

## Native and source boundaries

Read only bounded supported documents/source within the selected repository or an explicitly native-selected context source. Do not walk arbitrary parent/sibling projects to find `.fer`; linked-worktree external context requires a deliberate source authorization. Renderer input must never grant arbitrary filesystem paths, executables, receipts, endpoints or credentials. Use closed IPC, opaque authorized references, trusted sender checks and repository/lifetime fences before and after awaits. Reject links/special objects and oversized inputs honestly; do not hide scan incompleteness behind zero counts.

Do not run the archive's EXE/DLL/CMD/installer artifacts. Assess any source indexing helper independently and rebuild from reviewed source if needed; static/syntax references must not be labelled semantic caller proof. Local context data and caches remain outside ordinary Git changes; no generated source artifacts should be staged into the user's project.

## Acceptance

Strict vertical RED→GREEN slices, actual main/preload bridges and harmless scratch filesystem/Git fixtures, actual App browser tests in dark/light and narrow/wide dimensions, and inspected current docked/expanded screenshots. Test selected-file/root/comparison/source switches with deferred results, unavailable documents/indexes, unsafe paths, cancellation and failure preservation. Prove exact retained terminal DOM/PTY identity and no unsolicited bytes/Enter across context layout transitions. Independent security/correctness review precedes final canonical regression/build/current package readback. Synthetic UI/Node/Git proof does not establish native Mac/Windows, semantic analysis or authenticated-provider acceptance.

PR-only delivery after verified execution, with exact source readback and pinned owner-test instructions. No main merge, release upload, public deployment, schedules or unrelated Yosora changes.
