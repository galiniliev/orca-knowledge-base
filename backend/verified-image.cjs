// Keep the verifier's private pipe open across synchronous require(). The worker
// pumps stdio while the calling thread waits; no filesystem rendezvous or tokens.
const { Worker, workerData } = require('node:worker_threads');
const { join } = require('node:path');
const { readFileSync } = require('node:fs');
const { spawn } = require('node:child_process');

function hold({ image, state, root, release }) {
  const signal = value => { Atomics.store(state, 0, value); Atomics.notify(state, 0); };
  const script = readFileSync(join(__dirname, 'verify-image.ps1'), 'utf8');
  const child = spawn(join(root, 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64')], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    env: { ...process.env, PSModulePath: join(root, 'Modules'), KNOWLEDGE_IMAGE: image, KNOWLEDGE_RELEASE: JSON.stringify(release ?? null) },
  });
  child.on('error', () => signal(-1));
  child.stdin.on('error', () => signal(-1));
  child.on('close', code => signal(code === 0 && Atomics.load(state, 0) === 2 ? 3 : -1));
  let output = '';
  child.stdout.on('data', chunk => {
    output += chunk;
    if (output !== 'verified\r\n' && output !== 'verified\n') return;
    signal(1);
    Promise.resolve(Atomics.waitAsync(state, 0, 1).value).then(() => child.stdin.end('\n'));
  });
}

if (workerData?.knowledgeImageGuard) {
  try { hold(workerData); } catch (error) {
    // The parent cannot dispatch worker errors while blocked in Atomics.wait.
    Atomics.store(workerData.state, 0, -1);
    Atomics.notify(workerData.state, 0);
    throw error;
  }
}
module.exports = function withVerifiedImage(image, load, release) {
  // Windows environment lookups are case-insensitive only on the main thread.
  const systemRoot = process.env.SystemRoot;
  if (!systemRoot || !/^[A-Za-z]:\\[^\\]/.test(systemRoot) || systemRoot.includes('\0')) {
    throw new Error('Native image authentication requires an absolute SystemRoot');
  }
  const root = join(systemRoot, 'System32/WindowsPowerShell/v1.0');
  const state = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(__filename, { workerData: { knowledgeImageGuard: true, image, state, root, release } });
  worker.on('error', () => {}); // A worker failure cannot produce a successful handshake.
  try {
    Atomics.wait(state, 0, 0, 30000);
    if (Atomics.load(state, 0) !== 1) throw new Error('Native image authentication failed');
    const assertHeld = () => {
      if (Atomics.load(state, 0) !== 1) throw new Error('Native image guard lost');
    };
    const result = load(assertHeld);
    assertHeld();
    return result;
  } finally {
    if (Atomics.compareExchange(state, 0, 1, 2) === 1) {
      Atomics.notify(state, 0);
      Atomics.wait(state, 0, 2, 5000);
    }
    void worker.terminate();
    if (Atomics.load(state, 0) !== 3) throw new Error('Native image authentication or guard release failed');
  }
};
