# Steelmoth Full Antigravity Support (Steelmoth Official Plugin #4)

Full interactive Google Antigravity ACP companion plugin for [Steelmoth](https://github.com/canarybuilds/steelmoth). Runs strictly inside your isolated **Agent VM** so Steelmoth users can select Antigravity directly as an agent's main brain while controlling shared apps (like Notion), Memory, Skills, approval strictness, and the idle sleep timer from **Settings → Google**.

## Security & Compliance Guarantees

- **Unmodified `agy acp --stdio --sandbox`:** Never extracts or stores personal Google OAuth tokens, sends honest `clientInfo: { name: "steelmoth" }`, omits system prompt injection on personal Google sign-in, and hard-blocks non-Gemini (`claude-*`) models.
- **Selective Per-App Bridge:** Only connects Steelmoth's ephemeral Bearer-authenticated loopback MCP bridge when specific apps (e.g., Notion) or Memory/Skills are turned on in **Settings → Google**.
- **Recoverable Mid-Approval Cancel:** Cancelling mid-approval sends `session/cancel` and resolves the pending permission RPC with `cancelled` so the next user message works cleanly without wedging the session.

## Tests

```bash
npm test
```
