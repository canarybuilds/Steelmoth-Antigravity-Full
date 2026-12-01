/**
 * Steelmoth Full Antigravity Support HTTP server (default 127.0.0.1:8097).
 * Endpoints:
 *   GET  /plugin.json : Steelmoth Runtime Plugin manifest
 *   GET  /health      : Awake/sleeping status, RSS MB, Google tier, active session count
 *   POST /sleep       : Put warm agy acp runtime to sleep immediately
 *   POST /acp/turn    : Streaming NDJSON ACP turn endpoint for Steelmoth Mode B
 *   POST /mcp         : Status & sleep management MCP tools
 */
import http from 'node:http';
import { PLUGIN_MANIFEST, verifySharedSecret } from './core.mjs';
import { AgyFullRuntime } from './runtime.mjs';

const PORT = Number(process.env.PORT || 8097);
const HOST = process.env.HOST || '127.0.0.1';
const SHARED_SECRET = (process.env.AGY_FULL_SECRET || '').trim();

export function createAgyFullServer(runtime = new AgyFullRuntime(), sharedSecret = SHARED_SECRET) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const json = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };

    if (req.method === 'GET' && url.pathname === '/plugin.json') {
      return json(200, PLUGIN_MANIFEST);
    }

    if (req.method === 'GET' && url.pathname === '/health') {
      const authed = verifySharedSecret(req.headers.authorization, sharedSecret);
      return json(200, {
        ok: true,
        service: PLUGIN_MANIFEST.id,
        version: PLUGIN_MANIFEST.version,
        authRequired: !!sharedSecret,
        authenticated: authed,
        ...runtime.status(),
      });
    }

    if (!verifySharedSecret(req.headers.authorization, sharedSecret)) {
      return json(401, { ok: false, error: 'Unauthorized' });
    }

    if (req.method === 'POST' && url.pathname === '/sleep') {
      await runtime.sleep();
      return json(200, { ok: true, ...runtime.status() });
    }

    if (req.method === 'POST' && url.pathname === '/acp/turn') {
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 2 * 1024 * 1024) return json(413, { error: 'Payload too large' });
      }
      let body;
      try { body = JSON.parse(raw); } catch { return json(400, { error: 'Invalid JSON' }); }

      res.writeHead(200, {
        'Content-Type': 'application/x-ndjson',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      const ctrl = new AbortController();
      req.on('close', () => ctrl.abort());
      const emit = (evt) => {
        if (!res.writableEnded) res.write(`${JSON.stringify(evt)}\n`);
      };
      try {
        await runtime.runTurn(body, emit, ctrl.signal);
      } catch (e) {
        emit({ type: 'error', error: e instanceof Error ? e.message : String(e) });
      } finally {
        if (!res.writableEnded) res.end();
      }
      return;
    }

    if (req.method === 'POST' && url.pathname === '/mcp') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      let msg;
      try { msg = JSON.parse(raw); } catch { return json(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON' } }); }
      const id = msg?.id ?? null;
      if (msg?.method === 'initialize') {
        return json(200, {
          jsonrpc: '2.0',
          id,
          result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: PLUGIN_MANIFEST.id, version: PLUGIN_MANIFEST.version } },
        });
      }
      if (typeof msg?.method === 'string' && msg.method.startsWith('notifications/')) {
        res.writeHead(202, { 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      if (msg?.method === 'tools/list') {
        return json(200, {
          jsonrpc: '2.0',
          id,
          result: {
            tools: [
              { name: 'agy_full_status', description: 'Check Full Antigravity ACP runtime status inside the Agent VM.', inputSchema: { type: 'object', properties: {} } },
              { name: 'agy_full_sleep', description: 'Put Full Antigravity ACP runtime to sleep to free Agent VM RAM.', inputSchema: { type: 'object', properties: {} } },
            ],
          },
        });
      }
      if (msg?.method === 'tools/call') {
        const name = String(msg?.params?.name ?? '');
        if (name === 'agy_full_status') return json(200, { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(runtime.status()) }] } });
        if (name === 'agy_full_sleep') {
          await runtime.sleep();
          return json(200, { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'Full Antigravity runtime is now asleep.' }] } });
        }
        return json(200, { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: `Unknown tool: ${name}` }] } });
      }
      return json(200, { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${msg?.method}` } });
    }

    return json(404, { error: 'Not found' });
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const srv = createAgyFullServer();
  srv.listen(PORT, HOST, () => {
    console.log(`[steelmoth-antigravity-full] listening on http://${HOST}:${PORT}`);
  });
}
