# Agent and Review activity outlines

A thin travelling outline indicates a supported activity observation. Attention remains on its own tab until you open it. The original upright rail, terminal processes and xterm instances are retained. Acknowledging a tab sends no input. Reduced motion uses a static, labelled outline instead.

## What the status means

- **Starting session:** launch is pending.
- **Session active — turn activity unavailable:** the CLI process is alive, but no reliable turn observation is available. This is not a claim the model is working.
- **Request submitted — policy/start pending:** a supported provider hook observed a request. Provider approval/policy may still prevent execution.
- **Approval request / response stop observed:** check the tab. A stop hook can be blocked by another hook and does not prove a job is complete.
- **Session ended / Failed / Session stopped:** actual process-lifecycle state, not model acceptance criteria.

No completion is inferred from output silence, terminal text or bracketed-paste readiness. The current integration does **not** implement universal per-turn Done detection or verify that a requested job's tests passed.

## Supported observation contracts

- **Claude Code 2.1.340, POSIX native executable:** launch-scoped additive hooks support the first request's observations. Later ambiguous submissions fall back to unknown because these hooks lack a documented turn ID.
- **Codex 0.175.0, POSIX native executable:** turn-ID-correlated repeated observations, subject to provider hook trust and managed policy. Existing notification settings are not overwritten. Blockable Stop remains an observation, not final completion.
- **OpenCode, Windows, other releases, unavailable/untrusted runtime, or disabled/untrusted hooks:** ordinary lifecycle/unknown fallback. The CLI remains usable; Rift does not change permission policy or bypass provider trust to obtain a status.

Only private launch-scoped helper settings are created. Provider global configuration and authentication caches are not modified. Hook content is discarded; the application consumes bounded informational event metadata. Same-user provider tools are not an OS sandbox, and these indicators never authorize Git operations, tool approvals or model submission.

Automated checks use harmless CLI/PTY fixtures. Live authenticated providers and packaged macOS/Windows behaviour remain owner-side acceptance checks.
