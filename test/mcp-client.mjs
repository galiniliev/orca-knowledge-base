// Small stdio MCP test client; this is not a server or a production transport.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
export async function connectStdio({ command, args, env }) {
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, ...(env ? { env } : {}) });
  let buffer = '', stderr = '', sequence = 0;
  const pending = new Map();
  const rejectAll = (error) => { for (const p of pending.values()) { clearTimeout(p.timer); p.reject(error); } pending.clear(); };
  child.stderr.on('data', data => { stderr = (stderr + data).slice(-16000); });
  child.stdout.on('data', data => {
    buffer += data;
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
      if (!line.trim()) continue;
      try {
        const message = JSON.parse(line);
        assert.equal(message.jsonrpc, '2.0');
        const p = pending.get(message.id);
        if (!p) continue;
        clearTimeout(p.timer); pending.delete(message.id);
        if (message.error) p.reject(Object.assign(new Error(message.error.message), { code: message.error.code }));
        else p.resolve(message.result);
      } catch (error) { rejectAll(error); }
    }
  });
  child.on('error', rejectAll);
  child.on('exit', (code) => rejectAll(new Error(`MCP exited ${code}: ${stderr}`)));
  function rpc(method, params = {}) {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`MCP timeout: ${method}: ${stderr}`)); }, 30000);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }
  const client = {
    child,
    async listTools() { const result = await rpc('tools/list'); assert(Array.isArray(result.tools)); return result; },
    async callTool(input) {
      try { const result = await rpc('tools/call', input); assert(Array.isArray(result.content)); return result; }
      catch (error) { if (error.code === -32602) return { isError: true, content: [{ type: 'text', text: error.message }] }; throw error; }
    },
    async close() {
      if (child.exitCode !== null) return;
      const exited = once(child, 'exit'); child.stdin.end();
      const timer = setTimeout(() => child.kill(), 2000);
      try { await exited; } finally { clearTimeout(timer); }
    },
    stderr: () => stderr,
  };
  try {
    client.initialized = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'knowledge-package-test', version: '1.0.0' } });
    assert.equal(client.initialized.protocolVersion, '2025-03-26');
    assert.equal(client.initialized.serverInfo.name, 'orca-knowledge');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    return client;
  } catch (error) { await client.close(); throw error; }
}
