import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PLUGIN_MANIFEST, buildSessionMcpServers, isGeminiModel } from '../src/core.mjs';
import { AgyFullRuntime } from '../src/runtime.mjs';
import { createAgyFullServer } from '../src/server.mjs';

function writeFakeFullAgy(dir) {
  const script = path.join(dir, 'fake-agy-full.mjs');
  fs.writeFileSync(script, `#!/usr/bin/env node
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
const send = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
let waitingPerm = null;
let sessionCount = 0;

rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);

  // Client response to our session/request_permission RPC
  if (msg.id && waitingPerm && msg.id === waitingPerm.permRpcId) {
    const promptId = waitingPerm.promptId;
    const outcome = msg.result?.outcome?.outcome;
    waitingPerm = null;
    if (outcome === 'cancelled') {
      return send({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'cancelled' } });
    }
    return send({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'end_turn' } });
  }

  if (msg.method === 'initialize') {
    if (msg.params?.clientInfo?.name !== 'steelmoth') {
      return send({ jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: 'bad clientInfo' } });
    }
    return send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
  }
  if (msg.method === 'authenticate') {
    return send({ jsonrpc: '2.0', id: msg.id, result: { _meta: { antigravity: { tier: { id: 'g1-pro-tier', name: 'Google AI Pro' } } } } });
  }
  if (msg.method === 'session/load') {
    if (msg.params.sessionId === 'expired-uuid') {
      return send({ jsonrpc: '2.0', id: msg.id, error: { code: -32002, message: 'Session not found: expired-uuid' } });
    }
    return send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: msg.params.sessionId } });
  }
  if (msg.method === 'session/new') {
    // Verify oauth-personal never injects _meta.antigravity.systemPrompt
    if (msg.params?._meta?.antigravity?.systemPrompt) {
      return send({ jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: 'systemPrompt forbidden on oauth-personal' } });
    }
    sessionCount += 1;
    const sid = 'warm-sess-' + sessionCount;
    const hasMcp = Array.isArray(msg.params?.mcpServers) && msg.params.mcpServers.length === 1;
    return send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: sid, _testHasMcp: hasMcp } });
  }
  if (msg.method === 'session/set_model' || msg.method === 'session/set_mode' || msg.method === 'session/close') {
    return send({ jsonrpc: '2.0', id: msg.id, result: {} });
  }
  if (msg.method === 'session/cancel') {
    return; // wait for pending permission RPC reply, matching real agy turn.go
  }
  if (msg.method === 'session/prompt') {
    if (waitingPerm) {
      return send({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'the running prompt is waiting for a permission or question answer' } });
    }
    const text = msg.params.prompt[0]?.text || '';
    if (text === 'TRIGGER_PERM') {
      waitingPerm = { permRpcId: 9001, promptId: msg.id };
      return send({
        jsonrpc: '2.0',
        id: 9001,
        method: 'session/request_permission',
        params: {
          sessionId: msg.params.sessionId,
          toolCall: { toolCallId: 'tc_1', kind: 'write_file', title: 'Write a.txt', rawInput: { path: 'a.txt' } },
          options: [{ optionId: 'opt_once', kind: 'allow_once' }, { optionId: 'opt_deny', kind: 'reject_once' }],
        },
      });
    }
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: msg.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ACK:' + text } } } });
    return send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
  }
});
`, { mode: 0o755 });
  return script;
}

describe('Steelmoth Full Antigravity Support', () => {
  test('builds minimal mcpServers only when bridge is toggled on and blocks non-Gemini models', () => {
    assert.deepEqual(buildSessionMcpServers(undefined), []);
    const servers = buildSessionMcpServers({ url: 'http://127.0.0.1:8787/api/google/bridge/mcp', bearerToken: 'tok123' });
    assert.equal(servers.length, 1);
    assert.equal(servers[0].name, 'steelmoth');
    assert.equal(isGeminiModel('gemini-4-neon-high'), true);
    assert.equal(isGeminiModel('claude-sonnet-5-5-high'), false);
  });

  test('recovers cleanly from expired session/load (-32002) and reuses warm session across turns', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-agy-full-test-'));
    const rt = new AgyFullRuntime({ agyBin: writeFakeFullAgy(tmp), workspaceDir: tmp, useSandbox: false });
    const events = [];

    const t1 = await rt.runTurn(
      { sessionId: 'expired-uuid', modelId: 'gemini-4-hydrogen-high', authMode: 'oauth-personal', prompt: 'turn 1' },
      (e) => events.push(e),
    );
    assert.equal(t1.sessionId, 'warm-sess-1');
    assert.equal(t1.text, 'ACK:turn 1');
    assert.ok(events.some((e) => e.type === 'notice' && /expired on disk/i.test(e.text)));

    // Second turn reuses warm-sess-1 without spawning a second session
    const t2 = await rt.runTurn(
      { sessionId: t1.sessionId, modelId: 'gemini-4-hydrogen-high', authMode: 'oauth-personal', prompt: 'turn 2' },
      () => {},
    );
    assert.equal(t2.sessionId, 'warm-sess-1');
    assert.equal(t2.text, 'ACK:turn 2');

    await rt.sleep();
    assert.equal(rt.status().awake, false);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  test('mid-approval session/cancel settles pending permission RPC and leaves session recoverable for next turn', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-agy-full-cancel-'));
    const rt = new AgyFullRuntime({ agyBin: writeFakeFullAgy(tmp), workspaceDir: tmp, useSandbox: false });
    const ctrl = new AbortController();

    const canceled = await rt.runTurn(
      {
        modelId: 'gemini-4-hydrogen-high',
        authMode: 'oauth-personal',
        prompt: 'TRIGGER_PERM',
        onPermissionRequest: () => new Promise(() => {
          // Simulate user clicking Stop while permission card is waiting
          setTimeout(() => ctrl.abort(), 30);
        }),
      },
      () => {},
      ctrl.signal,
    );
    assert.equal(canceled.stopReason, 'cancelled');

    // Immediately sending another prompt on the SAME session succeeds (no "waiting for a permission" wedge!)
    const recovered = await rt.runTurn(
      { sessionId: canceled.sessionId, modelId: 'gemini-4-hydrogen-high', authMode: 'oauth-personal', prompt: 'after cancel' },
      () => {},
    );
    assert.equal(recovered.text, 'ACK:after cancel');
    assert.equal(recovered.stopReason, 'end_turn');

    await rt.sleep();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  test('streams NDJSON from /acp/turn and serves valid /plugin.json', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-agy-full-srv-'));
    const rt = new AgyFullRuntime({ agyBin: writeFakeFullAgy(tmp), workspaceDir: tmp, useSandbox: false });
    const srv = createAgyFullServer(rt, 'fullsecret');
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const port = srv.address().port;

    const m = await (await fetch(`http://127.0.0.1:${port}/plugin.json`)).json();
    assert.equal(m.id, PLUGIN_MANIFEST.id);
    assert.equal(m.name, 'Full Antigravity Support');
    assert.equal(m.capabilities.acpBridge, '/acp');

    const notif = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fullsecret', 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    assert.equal(notif.status, 202);

    const res = await fetch(`http://127.0.0.1:${port}/acp/turn`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fullsecret', 'Content-Type': 'application/json' },
      body: JSON.stringify({ modelId: 'gemini-4-hydrogen-high', authMode: 'oauth-personal', prompt: 'hello stream' }),
    });
    assert.equal(res.status, 200);
    const lines = (await res.text()).trim().split('\n').map((l) => JSON.parse(l));
    assert.ok(lines.some((e) => e.type === 'delta' && e.text === 'ACK:hello stream'));
    assert.ok(lines.some((e) => e.type === 'done' && e.stopReason === 'end_turn'));

    await rt.sleep();
    srv.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});
