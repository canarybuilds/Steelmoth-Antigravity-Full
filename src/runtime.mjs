/**
 * Warm single-worker `agy acp --stdio --sandbox` session manager for
 * Steelmoth Full Antigravity Support (Official Plugin #4).
 *
 * Key invariants:
 *   - Reuses warm `sessionId` across turns to preserve ~30k-token prompt cache (~95%+ cache hits).
 *   - On `session/load` `-32002` (expired on disk), opens a clean `session/new` and emits a notice.
 *   - On mid-approval abort (`signal.aborted`), sends `session/cancel` AND replies `{ outcome: { outcome: "cancelled" } }`
 *     to the pending `session/request_permission` RPC so the session settles cleanly and remains recoverable.
 *   - Never sends `allow_always` to `agy`; only `allow_once`, `reject_once`, or `cancelled`.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  MAX_FRAME_BYTES,
  buildScrubbedAgyEnv,
  buildSessionMcpServers,
  detectAccountDisabledText,
  isConsumerTierId,
  isGeminiModel,
} from './core.mjs';

export class AgyFullRuntime {
  constructor(opts = {}) {
    this.agyBin = opts.agyBin || process.env.AGY_BIN || 'agy';
    this.workspaceDir = opts.workspaceDir || process.env.AGY_WORKSPACE || process.cwd();
    this.geminiApiKey = opts.geminiApiKey || process.env.GEMINI_API_KEY || '';
    this.useSandbox = opts.useSandbox !== false;
    this.clientVersion = opts.clientVersion || '0.1.0';
    this.idleSleepMs = Math.max(60_000, Number(opts.idleSleepMs ?? 10 * 60_000));

    this.proc = null;
    this.currentAuthMode = null;
    this.nextId = 1;
    this.pending = new Map();
    this.lineBuf = '';
    this.loadedSessions = new Set();
    this.googleTier = null;
    this.googleTierId = null;
    this.googleSignedIn = false;
    this.lastActivityAt = 0;
    this.idleTimer = null;
    this.activeTurn = null;
    this.pendingPermRpcId = null;
    this.tmpDir = null;

    process.once('exit', () => this.forceKillSync());
  }

  readRssMb() {
    if (!this.proc?.pid) return null;
    try {
      const st = fs.readFileSync(`/proc/${this.proc.pid}/status`, 'utf8');
      const m = st.match(/^VmRSS:\s+(\d+)\s+kB/m);
      return m ? Math.round(Number(m[1]) / 1024) : null;
    } catch {
      return null;
    }
  }

  status() {
    const awake = !!(this.proc && this.proc.exitCode === null);
    return {
      awake,
      pid: awake ? this.proc.pid : null,
      rssMb: awake ? this.readRssMb() : null,
      googleSignedIn: this.googleSignedIn,
      googleTier: this.googleTier,
      activeSessions: this.loadedSessions.size,
      idleSeconds: awake && this.lastActivityAt ? Math.max(0, Math.round((Date.now() - this.lastActivityAt) / 1000)) : null,
      idleSleepMinutes: Math.round(this.idleSleepMs / 60_000),
    };
  }

  _bumpIdle(minutesOverride) {
    if (typeof minutesOverride === 'number' && Number.isFinite(minutesOverride)) {
      this.idleSleepMs = Math.max(2, Math.min(60, Math.round(minutesOverride))) * 60_000;
    }
    this.lastActivityAt = Date.now();
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (!this.activeTurn && this.pendingPermRpcId === null) void this.sleep();
    }, this.idleSleepMs);
    this.idleTimer.unref?.();
  }

  async _writeFrame(obj) {
    if (!this.proc?.stdin || this.proc.stdin.destroyed) throw new Error('agy acp stdin is closed');
    const line = `${JSON.stringify(obj)}\n`;
    if (!this.proc.stdin.write(line)) {
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('agy acp stdin drain timeout')), 10_000);
        this.proc.stdin.once('drain', () => { clearTimeout(t); resolve(); });
      });
    }
  }

  _rpc(method, params, timeoutMs = 30_000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`RPC timeout on ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this._writeFrame({ jsonrpc: '2.0', id, method, params }).catch((e) => {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e);
      });
    });
  }

  _handleLine(line) {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }

    if (msg.method && msg.id !== undefined) {
      if (msg.method === 'session/request_permission') {
        this.pendingPermRpcId = msg.id;
        const turn = this.activeTurn;
        if (turn?.onPermissionRequest) {
          Promise.resolve(turn.onPermissionRequest(msg.id, msg.params)).then((reply) => {
            if (this.pendingPermRpcId === msg.id) this.pendingPermRpcId = null;
            return this._writeFrame({ jsonrpc: '2.0', id: msg.id, result: reply });
          }).catch(() => {
            if (this.pendingPermRpcId === msg.id) this.pendingPermRpcId = null;
            return this._writeFrame({ jsonrpc: '2.0', id: msg.id, result: { outcome: { outcome: 'cancelled' } } }).catch(() => {});
          });
        } else {
          // Non-interactive fail-closed: never auto-allow.
          const opts = Array.isArray(msg.params?.options) ? msg.params.options : [];
          const rejectOpt = opts.find((o) => o?.kind === 'reject_once');
          const reply = rejectOpt
            ? { outcome: { outcome: 'selected', optionId: rejectOpt.optionId } }
            : { outcome: { outcome: 'cancelled' } };
          this.pendingPermRpcId = null;
          void this._writeFrame({ jsonrpc: '2.0', id: msg.id, result: reply }).catch(() => {});
        }
        return;
      }
      void this._writeFrame({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32601, message: `Unsupported client RPC: ${msg.method}` },
      }).catch(() => {});
      return;
    }

    if (msg.method === 'session/update' && this.activeTurn?.onUpdate) {
      this.activeTurn.onUpdate(msg.params);
      return;
    }

    if (msg.id !== undefined && this.pending.has(msg.id)) {
      const entry = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) {
        const err = new Error(msg.error.message || `JSON-RPC error ${msg.error.code}`);
        err.code = msg.error.code;
        entry.reject(err);
      } else {
        entry.resolve(msg.result);
      }
    }
  }

  async ensureReady(authMode = 'oauth-personal') {
    const mode = authMode === 'gemini-api-key' ? 'gemini-api-key' : 'oauth-personal';
    if (this.proc && this.proc.exitCode === null && this.currentAuthMode === mode) return;
    if (this.proc) await this.sleep();

    this.tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-agy-full-'));
    fs.chmodSync(this.tmpDir, 0o700);

    const args = ['acp', '--stdio'];
    if (this.useSandbox) args.push('--sandbox');
    if (mode === 'gemini-api-key') {
      if (!this.geminiApiKey) throw new Error('GEMINI_API_KEY is required in gemini-api-key mode.');
      const apiDir = path.join(this.tmpDir, 'api-profile');
      fs.mkdirSync(apiDir, { recursive: true, mode: 0o700 });
      args.push('--app-data-dir', apiDir, '--gemini-dir', path.join(this.tmpDir, 'gemini'));
    }

    const env = buildScrubbedAgyEnv(process.env, {
      tmpDir: this.tmpDir,
      authMode: mode,
      geminiApiKey: this.geminiApiKey,
    });

    const child = spawn(this.agyBin, args, {
      cwd: this.workspaceDir,
      env,
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.proc = child;
    this.currentAuthMode = mode;
    this.lineBuf = '';

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      this.lineBuf += chunk;
      if (Buffer.byteLength(this.lineBuf, 'utf8') > MAX_FRAME_BYTES) {
        const err = new Error(`agy acp stdout frame exceeded ${MAX_FRAME_BYTES} bytes`);
        for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(err); }
        this.pending.clear();
        this.forceKillSync();
        return;
      }
      let nl = this.lineBuf.indexOf('\n');
      while (nl >= 0) {
        const line = this.lineBuf.slice(0, nl);
        this.lineBuf = this.lineBuf.slice(nl + 1);
        this._handleLine(line);
        nl = this.lineBuf.indexOf('\n');
      }
    });

    child.on('exit', () => {
      const err = new Error('agy acp worker exited');
      for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(err); }
      this.pending.clear();
      this.proc = null;
      this.loadedSessions.clear();
      this.pendingPermRpcId = null;
    });

    await this._rpc('initialize', {
      protocolVersion: 1,
      clientInfo: { name: 'steelmoth', version: this.clientVersion },
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    }, 15_000);

    const authRes = await this._rpc('authenticate', { methodId: mode }, 15_000);
    const tier = authRes?._meta?.antigravity?.tier;
    if (mode === 'gemini-api-key' && isConsumerTierId(tier?.id)) {
      await this.sleep();
      throw new Error('Aborted: agy acp silently fell back to a consumer Google OAuth tier while gemini-api-key mode was active.');
    }
    this.googleSignedIn = true;
    this.googleTier = typeof tier?.name === 'string' ? tier.name : null;
    this.googleTierId = typeof tier?.id === 'string' ? tier.id : null;
    this._bumpIdle();
  }

  async runTurn(opts, emit, signal) {
    const authMode = opts.authMode === 'gemini-api-key' ? 'gemini-api-key' : 'oauth-personal';
    const modelId = String(opts.modelId ?? 'gemini-4-hydrogen-high').trim();
    if (!isGeminiModel(modelId)) {
      throw new Error(`Model "${modelId}" is blocked: only Gemini models are permitted on Antigravity ACP.`);
    }

    await this.ensureReady(authMode);
    const mcpServers = buildSessionMcpServers(opts.steelmothMcpBridge);
    let sessionId = typeof opts.sessionId === 'string' && opts.sessionId.trim() ? opts.sessionId.trim() : null;

    if (sessionId && !this.loadedSessions.has(sessionId)) {
      try {
        await this._rpc('session/load', { sessionId, cwd: this.workspaceDir, mcpServers }, 20_000);
        this.loadedSessions.add(sessionId);
      } catch (e) {
        if (e?.code === -32002 || /session not found/i.test(String(e?.message))) {
          emit({ type: 'notice', tone: 'info', text: 'Previous Antigravity session expired on disk; started a fresh session.' });
          sessionId = null;
        } else {
          throw e;
        }
      }
    }

    if (!sessionId) {
      // On oauth-personal, _meta.antigravity.systemPrompt is NEVER sent so agy owns 100% of its system prompt.
      const created = await this._rpc('session/new', { cwd: this.workspaceDir, mcpServers }, 25_000);
      sessionId = created.sessionId;
      this.loadedSessions.add(sessionId);
    }

    emit({ type: 'session', sessionId, tier: this.googleTier, tierId: this.googleTierId });
    await this._rpc('session/set_model', { sessionId, modelId }, 10_000);
    await this._rpc('session/set_mode', { sessionId, modeId: opts.approvalMode === 'workspace' ? 'accept-edits' : 'default' }, 10_000);

    let fullText = '';
    const onAbort = () => {
      void this._writeFrame({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId } }).catch(() => {});
      if (this.pendingPermRpcId !== null) {
        const rid = this.pendingPermRpcId;
        this.pendingPermRpcId = null;
        void this._writeFrame({ jsonrpc: '2.0', id: rid, result: { outcome: { outcome: 'cancelled' } } }).catch(() => {});
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    this.activeTurn = {
      sessionId,
      onPermissionRequest: opts.onPermissionRequest,
      onUpdate: (params) => {
        const u = params?.update;
        if (u?.sessionUpdate === 'agent_message_chunk' && u?.content?.type === 'text') {
          const text = String(u.content.text ?? '');
          fullText += text;
          emit({ type: 'delta', text });
        }
      },
    };

    try {
      const res = await this._rpc(
        'session/prompt',
        { sessionId, prompt: [{ type: 'text', text: String(opts.prompt ?? '') }] },
        300_000,
      );
      this._bumpIdle(opts.idleSleepMinutes);
      emit({
        type: 'done',
        sessionId,
        stopReason: res?.stopReason ?? 'end_turn',
        accountDisabled: detectAccountDisabledText(fullText),
      });
      return { sessionId, stopReason: res?.stopReason ?? 'end_turn', text: fullText };
    } finally {
      signal?.removeEventListener('abort', onAbort);
      this.activeTurn = null;
    }
  }

  async sleep() {
    if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null; }
    const child = this.proc;
    if (!child) return;
    for (const sid of this.loadedSessions) {
      await Promise.race([
        this._rpc('session/close', { sessionId: sid }, 500),
        new Promise((r) => setTimeout(r, 500)),
      ]).catch(() => {});
    }
    try { child.stdin?.end(); } catch { /* ignore */ }
    await new Promise((resolve) => {
      const killer = setTimeout(() => { this.forceKillSync(); resolve(); }, 2000);
      child.once('exit', () => { clearTimeout(killer); resolve(); });
      try { process.kill(-child.pid, 'SIGTERM'); } catch { /* gone */ }
    });
    this.proc = null;
    this.loadedSessions.clear();
    if (this.tmpDir) {
      try { fs.rmSync(this.tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
      this.tmpDir = null;
    }
  }

  forceKillSync() {
    const pid = this.proc?.pid;
    if (pid) {
      try { process.kill(-pid, 'SIGKILL'); } catch { /* ignore */ }
      try { process.kill(pid, 'SIGKILL'); } catch { /* ignore */ }
    }
    this.proc = null;
    this.loadedSessions.clear();
  }
}
