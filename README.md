# Steelmoth Full Antigravity Support

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933.svg)](https://nodejs.org/)
[![Dependencies](https://img.shields.io/badge/runtime%20deps-0-brightgreen.svg)](package.json)
[![ACP](https://img.shields.io/badge/ACP-JSON--RPC%202.0-4285F4.svg)](https://antigravity.google/)

Full interactive Google Antigravity ACP companion plugin for **Steelmoth** that runs strictly inside your isolated **Agent VM**. Lets you select Google Antigravity (`gemini-*` models) directly as an agent's primary chat brain while controlling selective app sharing (such as Notion), Memory, Skills, approval strictness, and the idle sleep timer from **Steelmoth → Settings → Google**.

> **Choosing between the two Antigravity plugins:**
> - Use **Steelmoth Full Antigravity Support** (this repo, port `8097`) when you want to chat directly with Antigravity as an agent's main brain with persistent warm sessions and optional selective access to Steelmoth apps.
> - Use **[Steelmoth AGY Agent](https://github.com/canarybuilds/Steelmoth-AGY-Agent)** (port `8096`) when you want a lighter setup where your regular Steelmoth model (Mistral, OpenAI, Grok) stays in charge of everyday chat, routines, and apps and delegates only heavy coding/research to Antigravity.

---

## Table of Contents

- [Features](#features)
- [Architecture](#architecture)
- [Prerequisites](#prerequisites)
- [Quick Start (Inside Your Agent VM)](#quick-start-inside-your-agent-vm)
- [Connecting & Configuring in Steelmoth](#connecting--configuring-in-steelmoth)
- [Trade-Offs & Personal Google Sign-In Rules](#trade-offs--personal-google-sign-in-rules)
- [Configuration Reference](#configuration-reference)
- [HTTP Endpoints & MCP Tools](#http-endpoints--mcp-tools)
- [Security & Compliance Guarantees](#security--compliance-guarantees)
- [Guides](#guides)
- [Troubleshooting & Operations](#troubleshooting--operations)
- [Development & Testing](#development--testing)
- [Contributing & License](#contributing--license)

---

## Features

- **Direct streaming ACP brain (`POST /acp/turn`):** Streams incremental NDJSON responses, thoughts, tool updates, and approval events straight into Steelmoth chat.
- **Warm session prompt-cache reuse:** Reuses a single warm `agy acp --stdio --sandbox` session across turns so Antigravity's ~30k-token baseline prompt stays cached across follow-up messages, and recovers automatically from `-32002` expired sessions on disk.
- **Selective per-app sharing (all off by default):** Keep Notion, Calendar, Memory, and Skills completely off, or opt in only the exact apps you want from **Settings → Google** via Steelmoth's ephemeral 256-bit Bearer loopback MCP bridge.
- **Recoverable mid-approval cancel:** Cancelling a turn mid-approval sends `session/cancel` and resolves the pending permission RPC with `cancelled` so the very next user message works cleanly without wedging the session.
- **Zero idle RAM waste & zero runtime dependencies:** Automatically puts the warm `agy` process (~385 MB RSS) to sleep after your chosen idle timeout (default 10 minutes) and runs purely on Node.js 22+ built-in modules.

---

## Architecture

```text
Steelmoth Server VM / Host (Vault, Memory, Connected Apps, Settings → Google)
        │                                             ▲
        │ POST /acp/turn (NDJSON stream, Bearer auth) │ Optional ephemeral MCP bridge
        │                                             │ (256-bit Bearer, ONLY if apps
        ▼                                             │  are toggled ON in Settings → Google)
┌─────────────────────────────────────────────────────────────────────────┐
│ Isolated Steelmoth Agent VM (one-way firewall, revoked sudo)            │
│                                                                         │
│  steelmoth-antigravity-full (:8097)                                     │
│    • GET  /plugin.json   (Steelmoth Plugin Manifest)                    │
│    • GET  /health        (Awake/sleeping, RSS MB, tier, sessions)       │
│    • POST /sleep         (Immediate sleep to free ~400 MB RAM)          │
│    • POST /acp/turn      (Streaming ACP turn runner)                    │
│    • POST /mcp           (agy_full_status, agy_full_sleep)              │
│          │                                                              │
│          ▼  (allowlist-only scrubbed env, detached process group)       │
│  agy acp --stdio --sandbox   (unmodified Google Antigravity CLI)        │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## Prerequisites

- **Steelmoth v0.1.0+** running with a hardware-isolated **Agent VM** (Single Host + Agent VM or Two Separate VMs)
- Inside your **Agent VM**:
  - **Node.js 22+**
  - Unmodified **Google Antigravity CLI (`agy`)**, signed in interactively inside the Agent VM (`agy acp --login`) or configured with a `GEMINI_API_KEY`

---

## Quick Start (Inside Your Agent VM)

### 1. Run the installer inside the Agent VM

```bash
curl -fsSL https://raw.githubusercontent.com/canarybuilds/Steelmoth-Antigravity-Full/main/install.sh | bash
```

### 2. Start the plugin server

```bash
AGY_FULL_SECRET="$(cat ~/.config/steelmoth-antigravity-full/secret)" \
  node ~/.local/share/steelmoth-antigravity-full/src/server.mjs
```

See [docs/setup-and-settings.md](docs/setup-and-settings.md) for a `systemd --user` unit file so the runtime starts automatically on Agent VM boot.

### 3. Verify health

```bash
curl -fsS http://127.0.0.1:8097/health
```

---

## Connecting & Configuring in Steelmoth

1. Open **Steelmoth → Settings → Connections → Plugins**.
2. Select **Steelmoth Full Antigravity Support**, paste your **Bridge URL** (`http://127.0.0.1:8097` or your Agent VM private address) and **Shared Secret**, click **Detect**, and click **Install Plugin**.
3. Open **Steelmoth → Settings → Google**:
   - Turn on **Full Antigravity Support**.
   - Choose your Google sign-in tier (**Personal Google sign-in** or **Gemini API Key**).
   - Optionally toggle individual apps (such as **Notion**), **Memory**, or **Skills** (all start **off**).
   - Pick allowed Gemini models, approval strictness, and your idle sleep timer (2–60 minutes, default `10`).
4. In any agent's **Model** settings, select a **Google Antigravity (Gemini)** model and start a fresh chat.

---

## Trade-Offs & Personal Google Sign-In Rules

To keep personal Google accounts strictly within Google's interactive consumer guidelines, Steelmoth enforces these guardrails when using **Personal Google sign-in** (`oauth-personal`):

- **Higher baseline quota:** Antigravity loads its full workspace prompt (~30k tokens on a cold turn); warm session reuse preserves prompt caching across follow-up turns.
- **Interactive human turns only:** Scheduled background routines, outside-contact triggers, multi-agent rooms, and autonomous subagent loops are paused for agents set to personal Google sign-in. Switch to a **Gemini API Key** (or another provider) for automated background routines.
- **Fresh chat on provider switch:** Switching an existing chat from another AI provider to Antigravity starts a clean session instead of replaying cross-model history into Antigravity.

---

## Configuration Reference

See [.env.example](.env.example).

| Variable | Default | Description |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Bind address inside the Agent VM |
| `PORT` | `8097` | HTTP listening port |
| `AGY_FULL_SECRET` | *(required)* | Bearer token verified with constant-time comparison (`crypto.timingSafeEqual`) |
| `AGY_BIN` | `agy` | Path to the unmodified Google Antigravity CLI binary |
| `AGY_WORKSPACE` | `process.cwd()` | Working directory exposed to Antigravity inside the Agent VM |
| `GEMINI_API_KEY` | *(empty)* | Optional API key when using `gemini-api-key` mode |

---

## HTTP Endpoints & MCP Tools

### HTTP Endpoints

| Method & Path | Auth | Description |
| --- | --- | --- |
| `GET /plugin.json` | Public | Read-only Steelmoth Runtime Plugin manifest |
| `GET /health` | Optional Bearer | Returns awake/sleeping state, PID, RSS MB, Google tier, active session count, and idle seconds |
| `POST /sleep` | Bearer | Immediately shuts down the warm `agy acp` process group to reclaim ~400 MB Agent VM RAM |
| `POST /acp/turn` | Bearer | Streaming NDJSON (`application/x-ndjson`) ACP turn runner |
| `POST /mcp` | Bearer | Streamable HTTP MCP (`2025-06-18`) management endpoint |

### MCP Tools (`POST /mcp`)

| Tool | Description |
| --- | --- |
| `agy_full_status` | Reports awake/sleeping state, RSS memory, Google tier, and active session count |
| `agy_full_sleep` | Puts the warm Antigravity ACP runtime to sleep immediately |

---

## Security & Compliance Guarantees

- **Unmodified `agy acp --stdio --sandbox`:** Launches Google's binary directly with honest `clientInfo: { name: "steelmoth" }`, zero OAuth token extraction, and mandatory OS sandboxing.
- **Allowlist-only scrubbed child env:** Vault secrets, `AGY_FULL_SECRET`, and unrelated host variables never enter `/proc/<pid>/environ`.
- **Gemini-only model guard:** Hard-blocks third-party non-Gemini (`claude-*`) models advertised by `session/new`.
- **No permanent `allow_always` grants to `agy`:** Permission replies are scoped strictly per action (`allow_once`, `reject_once`, or `cancelled`) so Steelmoth remains the single authority over approvals.
- **Curated MCP bridge only:** When optional app sharing is toggled on, Steelmoth exposes only explicitly enabled apps and unconditionally excludes shell, SSH, Vault, and computer/browser primitives.
- **Fail-closed protections:** Zero-retry circuit breaker on account restriction messages, fail-closed abort on consumer `g1-*` fallback during `gemini-api-key` mode, and an 8 MiB stdout frame cap.

---

## Guides

- **[Agent VM Setup & Settings → Google Guide](docs/setup-and-settings.md)** — `systemd --user` setup, selective Notion/Memory sharing, sleep-timer tuning, and model selection.
- **[Security, Wire Compliance & Session Lifecycle Guide](docs/security-and-compliance.md)** — Deep dive on warm sessions, `-32002` recovery, mid-approval `session/cancel`, and personal vs. API-key boundaries.

---

## Troubleshooting & Operations

- **Session expired on disk (`-32002`):** Handled automatically — the runtime opens a fresh `session/new` and notifies Steelmoth cleanly.
- **Mid-approval cancel:** Clicking **Stop** during an approval prompt sends `session/cancel` and resolves the pending permission RPC with `cancelled` so the next message succeeds without restarting the runtime.
- **High Agent VM RAM usage:** Lower the idle sleep timer in **Settings → Google** (down to 2 minutes) or click **Sleep now**.

---

## Development & Testing

Zero external dependencies — run the built-in Node.js test suite directly:

```bash
npm test
```

---

## Contributing & License

Contributions and bug reports are welcome — please read [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) first.

Licensed under the [MIT License](LICENSE).
