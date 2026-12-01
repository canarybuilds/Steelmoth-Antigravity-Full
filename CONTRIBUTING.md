# Contributing to Steelmoth Full Antigravity Support

Thank you for contributing to **Steelmoth Full Antigravity Support**! We welcome bug reports, documentation improvements, and pull requests.

---

## Development Setup

### Prerequisites
- Node.js 22+
- Zero external npm packages required

### Running Tests

```bash
git clone https://github.com/canarybuilds/Steelmoth-Antigravity-Full.git
cd Steelmoth-Antigravity-Full
npm test
bash -n install.sh
```

The test suite uses mock ACP child scripts to test minimal `mcpServers` bridge construction, `-32002` expired session recovery, warm session reuse, mid-approval `session/cancel` settlement, and NDJSON streaming without needing live Google credentials.

---

## Security & Compliance Guardrails

All pull requests must preserve these invariants:

1. **Zero runtime npm dependencies** — use Node.js 22+ built-in modules only.
2. **Allowlist-only child environment** — never pass `process.env` directly to `agy`.
3. **Never emit `allow_always` to `agy`** — only send `allow_once`, `reject_once`, or `cancelled`.
4. **Honest wire compliance** — keep `clientInfo` honest (`steelmoth`), enforce `isGeminiModel()`, keep `mcpServers` empty unless explicitly opted in, preserve consumer `g1-*` fallback detection, and preserve zero-retry account-disabled circuit breaking.
5. **Recoverable cancellation** — any change to `session/cancel` must still settle pending `session/request_permission` RPCs cleanly.
6. **Privacy hygiene** — never commit API keys, Bearer tokens, private hostnames, or local IP addresses.

---

## Submitting a Pull Request

1. Fork the repository and create a branch (`git checkout -b feat/my-change`).
2. Add or update tests in `test/agy-full.test.mjs`.
3. Verify `npm test` and `bash -n install.sh` pass cleanly.
4. Open a pull request describing **what** changed, **why**, and **how** it was verified.
