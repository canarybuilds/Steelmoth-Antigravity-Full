# Agent VM Setup & Settings → Google Guide

This guide walks through deploying **Steelmoth Full Antigravity Support** inside your isolated Steelmoth Agent VM and configuring every switch in **Steelmoth → Settings → Google**.

---

## 1. Install Inside Your Agent VM

Sign in to your **Agent VM** (never your Steelmoth Server Machine) and confirm Node.js 22+ and `agy` are installed:

```bash
node --version
agy --version
agy acp --login   # Required once when using Personal Google sign-in
```

Install the plugin:

```bash
curl -fsSL https://raw.githubusercontent.com/canarybuilds/Steelmoth-Antigravity-Full/main/install.sh | bash
```

---

## 2. Run Automatically via `systemd --user`

Create `~/.config/systemd/user/steelmoth-antigravity-full.service`:

```ini
[Unit]
Description=Steelmoth Full Antigravity Support (ACP Runtime)
After=network-online.target

[Service]
Type=simple
WorkingDirectory=%h/workspace
Environment=HOST=127.0.0.1
Environment=PORT=8097
Environment=AGY_WORKSPACE=%h/workspace
ExecStart=/usr/bin/env bash -lc 'export AGY_FULL_SECRET="$(cat "$HOME/.config/steelmoth-antigravity-full/secret")"; exec node "$HOME/.local/share/steelmoth-antigravity-full/src/server.mjs"'
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
```

Enable and start the unit:

```bash
systemctl --user daemon-reload
systemctl --user enable --now steelmoth-antigravity-full.service
systemctl --user status steelmoth-antigravity-full.service
```

---

## 3. Connect & Configure in Steelmoth

1. Open **Steelmoth → Settings → Connections → Plugins → Steelmoth Full Antigravity Support**.
2. Enter your Bridge URL (`http://127.0.0.1:8097`) and the secret from `~/.config/steelmoth-antigravity-full/secret`, then click **Detect** and **Install Plugin**.
3. Open **Steelmoth → Settings → Google**:

| Setting | Default | Trade-Off & Guidance |
| --- | --- | --- |
| **Full Antigravity Support** | Off | Enables direct Antigravity models in the Agent Model picker. Increases baseline quota usage (~30k tokens on cold sessions) and pauses scheduled routines on personal Google sign-in. |
| **Google Sign-In Tier** | Personal Google (`oauth-personal`) | Personal sign-in is strictly for owner-initiated interactive chats; switch to **Gemini API Key** if you need background routines or multi-agent automation. |
| **Shared Apps (e.g., Notion)** | All Off | Turning on an individual app exposes only that app's tools via Steelmoth's ephemeral loopback MCP bridge. More shared apps add tool-schema tokens to each session. |
| **Share Memory / Share Skills** | Off / Off | Opt in only when you want Antigravity to read your Steelmoth Memory notes or Skills directly. |
| **Approval Strictness** | Ask every time | Keeps Steelmoth as the approval gate before Antigravity writes files or runs workspace actions. |
| **Idle Sleep Timer** | `10 min` (range `2–60`) | Shorter timers free ~400 MB Agent VM RAM sooner; longer timers keep warm sessions cached between messages. |
