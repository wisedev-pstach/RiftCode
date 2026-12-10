# Agent and Review activity outlines

A thin travelling outline appears only while supported observations indicate processing. Attention remains on its own tab until you open it. The original upright rail, terminal processes and xterm instances are retained. Acknowledging a tab sends no input. Reduced motion uses a static, labelled outline instead.

## What the status means

- **Starting session / open / unknown:** static outline; an open process never causes animation.
- **Session active — turn activity unavailable:** the CLI process is alive, but no reliable turn observation is available. This is not a claim the model is working.
- **Request submitted — policy/start pending:** static; a supported provider hook observed a request, but provider approval/policy may still prevent execution.
- **Response received — check result:** a solid green rounded outline and check from a response-stop observation, distinct from amber approval waiting. The outline stays static and solid with reduced motion too. A blockable stop hook does not prove task success. Opening the tab clears unread attention only; the green response state remains until a new processing/request observation or an explicit lifecycle/scope reset.
- **Finished processing — check result:** a supported structured completion event also uses the static solid green outline; it does not verify the requested job.
- **Session ended / Failed / Session stopped:** actual process-lifecycle state, not model acceptance criteria. A clean process exit does not get the green response outline or a completion check.

Agent/Review rail buttons retain their normal status tooltips and accessible labels; hovering or focusing them opens no terminal preview. Context analysis retains its separate activity timeline.

No completion is inferred from output silence, terminal text or bracketed-paste readiness. The current integration does **not** implement universal per-turn Done detection or verify that a requested job's tests passed.

## Supported observation contracts

- **Claude Code 2.1.337 / 2.1.340, POSIX native executable:** launch-scoped additive hooks support the first request's observations. The exact released 2.1.337 `MessageDisplay` contract additionally reports assistant-text streaming: non-final segments animate with **Responding — assistant text streaming**; a final display segment stops animation without claiming the whole turn finished. This does not observe model thinking or tool execution. Later ambiguous submissions fall back to unknown. Other releases are not silently assumed compatible.
- **Codex 0.175.0, POSIX native executable:** turn-ID-correlated repeated observations, subject to provider hook trust and managed policy. Existing notification settings are not overwritten. Blockable Stop remains an observation, not final completion.
- **OpenCode, Windows, other releases, unavailable/untrusted runtime, or disabled/untrusted hooks:** ordinary lifecycle/unknown fallback. The CLI remains usable; Rift does not change permission policy or bypass provider trust to obtain a status.

Only private launch-scoped helper settings are created. Provider global configuration and authentication caches are not modified. Hook content is discarded; the application consumes bounded informational event metadata. Same-user provider tools are not an OS sandbox, and these indicators never authorize Git operations, tool approvals or model submission.

Automated checks use harmless CLI/PTY fixtures. Live authenticated providers and packaged macOS/Windows behaviour remain owner-side acceptance checks.
