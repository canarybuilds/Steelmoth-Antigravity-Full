# Security, Wire Compliance & Session Lifecycle Guide

**Steelmoth Full Antigravity Support** preserves strict security isolation and honest wire behavior across every ACP JSON-RPC frame exchanged with `agy acp --stdio --sandbox`.

---

## 1. Wire-Level Compliance Matrix

| Behavior | Personal Google Sign-In (`oauth-personal`) | Gemini API Key (`gemini-api-key`) |
| --- | --- | --- |
| Unmodified `agy acp --stdio --sandbox` | Required | Required |
| Honest `clientInfo: { name: "steelmoth" }` | Always | Always |
| OAuth token extraction or storage | Never | Never |
| Gemini models (`gemini-*`) | Allowed | Allowed |
| Third-party models (`claude-*`) | Hard-blocked | Hard-blocked |
| System prompt injection / cross-model history replay | Hard-blocked | Allowed by Steelmoth gate |
| Scheduled routines / outside-contact triggers / background loops | Hard-blocked | Allowed by Steelmoth gate |
| Consumer `g1-*` tier silent fallback check | N/A | Fail-closed abort with isolated `--app-data-dir` |

---

## 2. Selective MCP Bridge Boundary

When all app toggles in **Settings → Google** are **off**, `buildSessionMcpServers()` passes `mcpServers: []` to `agy` — Antigravity has zero network reach into Steelmoth.

When you explicitly turn on an app (for example **Notion**):
1. Steelmoth mints an ephemeral 256-bit Bearer token bound to `/api/google/bridge/mcp`.
2. Steelmoth exposes **only** the allowlisted tools for the enabled app(s), routing every tool call through Steelmoth's normal policy pipeline and `standInOutput`.
3. Shell, SSH, Vault credential, and computer/browser control primitives are unconditionally blocked from the bridge allowlist.

---

## 3. Session Lifecycle, Cache Hits & Recovery

- **Warm session reuse:** Keeping a single warm `agy acp` process with its `sessionId` alive preserves Antigravity's ~30k-token baseline prompt cache across follow-up turns in the same conversation.
- **Expired session recovery (`-32002`):** If a persisted `sessionId` is no longer present on disk after a restart or sleep cycle, `session/load` returns JSON-RPC error `-32002`. The runtime transparently opens a fresh `session/new` and emits a notice to Steelmoth.
- **Mid-approval `session/cancel`:** When a user cancels a turn while `agy` is awaiting a `session/request_permission` reply, the runtime sends both `session/cancel` **and** `{ outcome: { outcome: "cancelled" } }` for the pending permission RPC ID so the session returns to an idle, recoverable state for the next turn.
- **Never grants `allow_always`:** The runtime only replies with `allow_once`, `reject_once`, or `cancelled` so permanent permission rules stay governed solely by Steelmoth.
