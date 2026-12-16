# Agent and Review activity outlines

A thin travelling outline appears only while supported observations indicate processing. Attention remains on its own tab until you open it. The original upright rail, terminal processes and xterm instances are retained. Acknowledging a tab sends no input. Reduced motion uses a static, labelled outline instead.

## What the status means

- **Starting session** shows a travelling outline during launch. An open session with unknown activity stays static.
- **Session active — turn activity unavailable:** the CLI process is alive, but no reliable turn observation is available. This is not a claim the model is working.
- **Request submitted — policy/start pending** shows the starting outline while approval or policy checks may still prevent execution.
- **Response received — check result:** a solid green rounded outline and check from a response-stop observation, distinct from amber approval waiting. The outline stays static and solid with reduced motion too. A blockable stop hook does not prove task success. Opening the tab clears unread attention only; the green response state remains until a new processing/request observation or an explicit lifecycle/scope reset.
- **Finished processing — check result:** a supported structured completion event also uses the static solid green outline; it does not verify the requested job.
- **Session ended / Failed / Session stopped:** actual process-lifecycle state, not model acceptance criteria. A clean process exit does not get the green response outline or a completion check.

Agent/Review rail buttons retain their normal status tooltips and accessible labels; hovering or focusing them opens no terminal preview. Context analysis retains its separate activity timeline.

No completion is inferred from output silence, terminal text or bracketed-paste readiness. The current integration does **not** implement universal per-turn Done detection or verify that a requested job's tests passed.

## Supported observation contracts

- **Claude Code, POSIX native executable with advertised additive settings input:** on explicit Start, a bounded `--help` probe (5 seconds, 1 MiB) must advertise `--settings <file-or-json>` as a settings file/JSON string to load **more** settings from. There is no Claude version allowlist. Rift then uses the documented command-hook settings contract best-effort, including optional `MessageDisplay`. This probe checks the input flag/format and additive description, **not** every hook schema or future CLI semantics. Only accepted launch-scoped runtime callbacks can report observations: `SessionStart` binds the conversation; a matching first `UserPromptSubmit` gives static pending; a matching valid non-final `MessageDisplay` gives assistant-text streaming. A final display segment stops animation without claiming the whole turn finished. No model thinking/tool execution is inferred. Missing, changed or denied callbacks remain unknown; later ambiguous submissions fall back to unknown.
- **Codex** uses its existing turn-ID hooks on supported 0.175.0 POSIX launches. Without that observer Rift listens for Codex OSC 7501 status frames, verified with 0.177.4. Working starts the outline. Done marks a response and a subsequent idle signal preserves it. Idle alone ends animation without claiming a response. These terminal signals can also be emitted by child processes and are for display only.
- **OpenCode Mini** uses the bundled standalone plugin’s execution events. Thinking and tool calls belong to the same turn. Interruptions, failures and disconnects stop the animation. When the latest Thinking disclosure loses its prompt row or scrolls out of view, it stays accessible above the terminal.
- **Other launches** keep a static session indicator when no supported signal is available. Rift respects provider hook trust and permission settings.

Only private launch-scoped helper settings are created. Provider global configuration and authentication caches are not modified. Hook content is discarded; the application consumes bounded informational event metadata. Same-user provider tools are not an OS sandbox, and these indicators never authorize Git operations, tool approvals or model submission.

Automated checks use harmless CLI/PTY fixtures. Live authenticated providers and packaged macOS/Windows behaviour remain owner-side acceptance checks.

### Claude Code 2.1.341 verification and limits

The owner's exact `2.1.341 (Claude Code)` release is supported, not inferred from 2.1.337. The official npm `@anthropic-ai/claude-code-darwin-arm64@2.1.341` artifact was integrity-checked; its executable SHA-256 is `d8764aa714ef64a5b11dfc56015586a1c93f9d013444c721a86d9bc8b1fbebcd`. Its embedded hook descriptions retain `MessageDisplay`'s `turn_id`, `message_id`, zero-based `index`, `final`, and `delta`, plus command-hook exec-form `args`. This release embeds bytecode rather than the older readable hook implementation: those embedded contracts, the [official hook reference](https://code.claude.com/docs/en/hooks#messagedisplay), and the exact Linux release's bounded `--version`/`--help` probes establish the supported binding; they are not a live macOS model run or execution of an extracted parser.

Rift appends only `--settings <private-settings.json>` to the normal interactive argv, without changing `--setting-sources`, authentication, permissions, or managed policy. Each hook is `{type:"command",command:<absolute trusted Node executable>,args:[<private observer>,<private binding>],timeout:1}`: exec form, no shell interpolation. Native runtime identity and helper bytes are checked before launch; the private binding fences root, session generation, event sequence and authenticated mailbox metadata. Existing hook trust/disable policies still apply.

`UserPromptSubmit` is **before** processing and may be blocked: it gives a static request-pending state, not model-request-start proof. `MessageDisplay` observes assistant text only; tool-call-only responses, thinking, and model-request latency do not animate. `PreToolUse` is also before execution and can be blocked, so it is not used as a tool-processing signal. A short message can have only a final display batch, hence no streaming animation. A blockable `Stop` gives the persistent solid-green **Response received — check result**, never verified job completion. The current conservative no-universal-turn-correlation limitation remains: a second Claude submission becomes unknown rather than misattributing a late Stop.

Focused acceptance runs the real native materializer/helper/mailbox and TerminalService PTY transport into the actual App with a harmless contract consumer (no renderer-injected working event). It verifies exact-341 request → streaming → Stop, moving rendered pixels, static solid-green computed styling, retained terminal/xterm identity, and zero automatic input. No authenticated provider/model call was made. Evidence: `/opt/data/output/riftcode/tab-activity/claude-2.1.341/`.

## Update compatibility and honest limits

The capability check deliberately does not run a model, inspect accounts/auth caches, read executable strings, validate hook approval, or use `--help` as a hook-schema catalogue. The generated settings shape follows the [documented command-hook exec form](https://code.claude.com/docs/en/hooks#exec-form-and-shell-form); `MessageDisplay` is attempted, not claimed prevalidated on arbitrary future releases. A future CLI can change or reject that documented contract despite retaining the flag; this cannot be proved away by a no-model help probe. Rift does not automatically retry/restart a user session or reinterpret arbitrary output to hide that failure. No-event/policy-denied fallback remains static unknown. Runtime callback authentication scopes informational metadata to this private launch; it is not authorization or task-success evidence.

Focused compatibility regressions use a deliberately different synthetic version (`9.8.765`) with the same advertised settings capability, missing/incompatible advertisement with unchanged original argv, no-event policy fallback, and actual materialized-helper callbacks through the real PTY/polling/App path. They establish capability selection and transport, not that a nonexistent release or every future Claude release works. Evidence: `/opt/data/output/riftcode/tab-activity/capability-compatibility/`.

**Already-open terminals need an explicit user stop/start (or a new session) after updating to install launch hooks. Rift does not restart or inject configuration into an existing user session automatically.**
