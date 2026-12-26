const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { join, resolve, toNamespacedPath } = require('node:path');

// Orca verifies the installed plugin tree on every worker start. Setup must never
// modify that tree, and a checkout and installed worker must see the same pins.
function windowsReceiptPath(localAppData) {
  if (!/^[a-z]:\\/i.test(localAppData ?? '')) throw new Error('Knowledge requires a local absolute LOCALAPPDATA directory');
  return require('node:path').win32.join(localAppData, 'galiniliev.knowledge', 'windows-security.json');
}
const receiptPath = process.platform === 'win32' ? windowsReceiptPath(process.env.LOCALAPPDATA) : null;
const writeLanes = new Map();
const digestCache = new Map();
const WINDOWS_FILE_ALL_ACCESS = 0x1f01ff;
const binaryRelative = 'resources/node_modules/@orca/windows-security/build/Release/orca_windows_security.node';
const manifestRelative = 'resources/node_modules/@orca/windows-security/package.json';

function regularFile(path, maxBytes = Number.MAX_SAFE_INTEGER) {
  const info = fs.lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > maxBytes || fs.realpathSync(path) !== resolve(path)) {
    throw new Error('Windows security dependency must be an unlinked regular file');
  }
  return fs.readFileSync(path);
}
function digest(path) {
  const before = fs.lstatSync(path, { bigint: true });
  if (!before.isFile() || before.nlink !== 1n || fs.realpathSync(path) !== resolve(path)) {
    throw new Error('Unsafe Windows security dependency');
  }
  const stamp = s => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs, s.nlink].join(':');
  const key = stamp(before);
  const cached = digestCache.get(path);
  if (cached?.stamp === key) return cached.hash;
  const hash = createHash('sha256').update(regularFile(path)).digest('hex');
  if (stamp(fs.lstatSync(path, { bigint: true })) !== key) throw new Error('Windows security dependency changed while verifying');
  digestCache.set(path, { stamp: key, hash });
  return hash;
}
class InstallationChanged extends Error {}
function readInstallation() {
  const receipt = JSON.parse(regularFile(receiptPath, 16 * 1024).toString('utf8'));
  if (receipt.format !== 'orca-knowledge-windows-security-v1' || receipt.arch !== process.arch ||
      !['x64', 'arm64'].includes(receipt.arch) || typeof receipt.installation !== 'string' ||
      !/^([a-z]):\\/i.test(receipt.installation) || receipt.installation !== resolve(receipt.installation) ||
      fs.realpathSync(receipt.installation) !== receipt.installation) {
    throw new Error('Invalid Windows security installation receipt');
  }
  for (const [relative, expected] of [
    ['Orca.exe', receipt.orcaSha256], [manifestRelative, receipt.manifestSha256],
  ]) {
    if (!/^[a-f0-9]{64}$/.test(expected ?? '') || digest(join(receipt.installation, relative)) !== expected) {
      throw new InstallationChanged(`${relative} does not match the approved receipt; review the Orca update before rerunning setup`);
    }
  }
  const manifest = JSON.parse(regularFile(join(receipt.installation, manifestRelative), 64 * 1024).toString('utf8'));
  if (manifest.name !== '@orca/windows-security' || manifest.version !== receipt.packageVersion ||
      manifest.private !== true || !manifest.os?.includes('win32')) {
    throw new Error('Unrecognized Orca Windows security package');
  }
  return receipt;
}
// Never use the legacy nativeSha256 as authorization. Reuse only the object
// actually authenticated in this process, not an unrelated require.cache entry.
let loaded;
function loadAuthenticatedAddon(installation) {
  const path = join(installation, binaryRelative);
  const hash = digest(path);
  if (loaded) {
    if (loaded.path !== path || loaded.hash !== hash) throw new Error('Restart after Windows security update');
    return loaded.raw;
  }
  const raw = require('./verified-image.cjs')(path, () => {
    if (digest(path) !== hash || require.resolve(path) !== path || require.cache[path]) {
      throw new Error('Unexpected native image during acquisition');
    }
    return require(path);
  });
  loaded = { path, hash, raw };
  return raw;
}
function requireWindowsSecurity() {
  if (process.platform !== 'win32') return null;
  try {
    // No NODE_PATH, arbitrary module override, or automatic fallback. The operator-approved
    // host and manifest remain pinned; authenticate the native image independently.
    const receipt = readInstallation();
    const raw = loadAuthenticatedAddon(receipt.installation);
    for (const name of ['currentUserSid', 'getDaclAces', 'setDaclSddl', 'setDaclSddlAsync', 'grantAccess', 'grantAccessAsync']) {
      if (typeof raw[name] !== 'function') throw new Error(`Missing native export: ${name}`);
    }
    const userSid = raw.currentUserSid();
    if (!/^S-1-\d+(?:-\d+)+$/.test(userSid)) throw new Error('Invalid Windows account SID');
    const addon = {};
    for (const name of ['getDaclAces', 'setDaclSddl', 'setDaclSddlAsync', 'createFileWithDacl', 'readFileWithDacl', 'grantAccess', 'grantAccessAsync']) {
      addon[name] = (path, ...args) => raw[name](toNamespacedPath(path), ...args);
    }
    for (const name of ['setDaclSddlAsync', 'grantAccessAsync']) {
      addon[name] = (path, ...args) => {
        const namespaced = toNamespacedPath(path);
        const key = namespaced.toLowerCase();
        const run = () => raw[name](namespaced, ...args);
        const next = (writeLanes.get(key) ?? Promise.resolve()).then(run, run);
        const settled = next.catch(() => {});
        writeLanes.set(key, settled);
        void settled.then(() => { if (writeLanes.get(key) === settled) writeLanes.delete(key); });
        return next;
      };
    }
    // Preserve the host interface without using any credential API during setup/validation.
    for (const name of ['readGenericCredential', 'writeGenericCredential', 'compareAndWriteGenericCredential', 'clearStdHandleInheritance', 'spawnDetachedIsolated', 'isolatedSpawnBreaksAwayFromJob', 'tcpClientOwnerAsync']) {
      addon[name] = (...args) => raw[name](...args);
    }
    addon.hasNativeExport = (name) => typeof Object.getOwnPropertyDescriptor(raw, name)?.value === 'function';
    return { addon, userSid, modulePath: join(receipt.installation, binaryRelative) };
  } catch (error) {
    const detail = error instanceof InstallationChanged ? `: ${error.message}` : '';
    throw new Error(`Trusted Windows ACL support is unavailable${detail}; run node backend/configure-windows.mjs with the installed Orca directory before using Knowledge`, { cause: error });
  }
}
function loadWindowsSecurity() {
  // Recheck the receipt and full file identities on every use. Only unchanged identities
  // reuse their already verified digest; an updated/tampered install fails closed.
  return requireWindowsSecurity() ?? { error: `unsupported on ${process.platform}` };
}
function violation(security, path, directory) {
  const dacl = security.addon.getDaclAces(path);
  if (!dacl || (directory && !dacl.protected)) return 'Missing protected directory DACL';
  const allowed = new Set([security.userSid, 'S-1-5-18', 'S-1-5-32-544']);
  for (const ace of dacl.aces) {
    if (![0, 1].includes(ace.type) || (ace.type === 0 && !allowed.has(ace.sid))) return 'Unexpected Windows access rule';
  }
  const owner = dacl.aces.some(a => a.type === 0 && a.sid === security.userSid && !(a.flags & 8) &&
    ((a.mask & WINDOWS_FILE_ALL_ACCESS) === WINDOWS_FILE_ALL_ACCESS || (a.mask & 0x10000000)) &&
    (!directory || (a.flags & 3) === 3));
  return owner ? null : 'Missing owner full control';
}
function protectDirectory(security, path) {
  if (fs.realpathSync(path) !== resolve(path) || !fs.lstatSync(path).isDirectory()) throw new Error('Registry must be an unlinked directory');
  const sddl = `D:P(A;OICI;FA;;;S-1-5-18)(A;OICI;FA;;;S-1-5-32-544)(A;OICI;FA;;;${security.userSid})`;
  if (violation(security, path, true)) security.addon.setDaclSddl(path, sddl);
  if (violation(security, path, true)) throw new Error('Could not protect Knowledge registry directory');
}
function secureRegistry(directory, provision = false) {
  if (process.platform !== 'win32') return;
  const security = requireWindowsSecurity();
  if (!fs.existsSync(directory)) {
    if (!provision) return;
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    protectDirectory(security, directory);
  }
  if (fs.realpathSync(directory) !== resolve(directory) || !fs.lstatSync(directory).isDirectory()) throw new Error('Registry must be an unlinked directory');
  if (provision) protectDirectory(security, directory);
  if (violation(security, directory, true)) throw new Error('Knowledge registry directory ACL changed; owner review required');
  for (const name of ['registry.sqlite', 'registry.sqlite-wal', 'registry.sqlite-shm', 'registry.id']) {
    const path = join(directory, name);
    if (!fs.existsSync(path)) continue;
    const info = fs.lstatSync(path);
    if (!info.isFile() || info.nlink !== 1 || fs.realpathSync(path) !== path) throw new Error('Unsafe Knowledge registry file');
    if (violation(security, path, false)) throw new Error('Knowledge registry file ACL changed; owner review required');
  }
}
module.exports = { WINDOWS_FILE_ALL_ACCESS, loadWindowsSecurity, requireWindowsSecurity, secureRegistry,
  loadAuthenticatedAddon, windowsReceiptPath, receiptPath, binaryRelative, manifestRelative, regularFile, digest, protectDirectory };
