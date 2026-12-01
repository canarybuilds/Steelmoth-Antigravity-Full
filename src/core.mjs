/**
 * Pure core helpers for Steelmoth Full Antigravity Support (Official Plugin #4).
 */
import crypto from 'node:crypto';

export const PLUGIN_MANIFEST = {
  schemaVersion: 1,
  id: 'steelmoth-antigravity-full',
  name: 'Steelmoth Full Antigravity Support',
  version: '0.1.0',
  description: 'Direct interactive Google Antigravity ACP chat runtime running inside your Agent VM with selective per-app sharing.',
  category: 'agents',
  license: 'MIT',
  repoUrl: 'https://github.com/canarybuilds/Steelmoth-Antigravity-Full',
  capabilities: {
    mcp: '/mcp',
    acpBridge: '/acp',
    antigravityFull: true,
  },
  requirements: ['Agent VM', 'agy CLI'],
  tools: [
    { name: 'agy_full_status', title: 'Check Full Antigravity runtime status', tier: 'read' },
    { name: 'agy_full_sleep', title: 'Put Full Antigravity runtime to sleep', tier: 'read' },
  ],
};

export const MAX_FRAME_BYTES = 8 * 1024 * 1024;

export function isGeminiModel(modelId) {
  const s = String(modelId ?? '').trim().toLowerCase();
  return /^[a-z0-9][a-z0-9._-]{1,79}$/.test(s) && s.startsWith('gemini-');
}

export function isConsumerTierId(tierId) {
  const s = String(tierId ?? '').trim().toLowerCase();
  return s.startsWith('g1-') || s.includes('consumer') || s.includes('pro-tier') || s.includes('ultra-tier');
}

export function detectAccountDisabledText(text) {
  return /this service has been disabled in this account|violation of terms of service/i.test(String(text ?? ''));
}

export function buildScrubbedAgyEnv(sourceEnv, opts = {}) {
  const clean = Object.create(null);
  for (const k of ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TERM']) {
    if (typeof sourceEnv[k] === 'string' && sourceEnv[k]) clean[k] = sourceEnv[k];
  }
  if (opts.tmpDir) clean.TMPDIR = opts.tmpDir;
  if (opts.authMode === 'oauth-personal') {
    for (const k of ['XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS']) {
      if (typeof sourceEnv[k] === 'string' && sourceEnv[k]) clean[k] = sourceEnv[k];
    }
  } else if (opts.authMode === 'gemini-api-key' && opts.geminiApiKey) {
    clean.GEMINI_API_KEY = opts.geminiApiKey;
  }
  return clean;
}

export function verifySharedSecret(authHeader, expectedSecret) {
  if (!expectedSecret) return true;
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) return false;
  const provided = authHeader.slice(7).trim();
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expectedSecret, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Builds the ACP `mcpServers` array passed to `session/new` or `session/load`.
 * Empty when the user has zero shared apps/memory/skills (keeping quota minimal).
 */
export function buildSessionMcpServers(steelmothMcpBridge) {
  if (!steelmothMcpBridge?.url || !steelmothMcpBridge?.bearerToken) return [];
  return [
    {
      name: 'steelmoth',
      type: 'http',
      url: String(steelmothMcpBridge.url),
      headers: [{ name: 'Authorization', value: `Bearer ${String(steelmothMcpBridge.bearerToken)}` }],
    },
  ];
}
