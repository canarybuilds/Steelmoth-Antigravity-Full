# Security Policy

## Supported Versions

Security fixes are released on the `main` branch.

---

## Reporting a Vulnerability

**Please do not report security vulnerabilities in public GitHub issues.**

Use GitHub's private **Security Advisories** workflow (**Security → Advisories → Report a vulnerability**) on this repository and include:

- A description of the vulnerability and affected component (HTTP server, ACP runtime, permission handling, or MCP bridge wiring)
- Steps to reproduce or minimal test case
- Suggested mitigation, if known

We aim to acknowledge reports within 48 hours.

---

## Security Boundaries

- **Agent VM only:** Designed to run strictly inside an isolated Steelmoth Agent VM, never on the Server Machine holding Steelmoth's Vault or database.
- **Scrubbed child environment:** Child `agy acp` processes receive only allowlisted environment variables and never inherit `AGY_FULL_SECRET` or parent secrets.
- **Per-action permission authority:** Never grants permanent `allow_always` rules to `agy`; Steelmoth remains the approval authority.
- **Opt-in ephemeral MCP bridge:** `mcpServers` stays empty unless specific apps are enabled in **Settings → Google**, and uses an ephemeral 256-bit Bearer token.

---

## Public Issue Hygiene

Never post `AGY_FULL_SECRET`, `GEMINI_API_KEY`, ephemeral bridge tokens, Google OAuth tokens, or private hostnames/LAN IPs in public issues or logs.
