import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, copyFile, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import native from '../backend/windows-security.cjs';
assert.equal(native.windowsReceiptPath('C:\\Users\\Ada\\AppData\\Local'),
  'C:\\Users\\Ada\\AppData\\Local\\galiniliev.knowledge\\windows-security.json');
for (const invalid of [undefined, '', 'relative', 'C:relative', '\\\\server\\share']) {
  assert.throws(() => native.windowsReceiptPath(invalid), /LOCALAPPDATA/);
}
if (process.platform !== 'win32') { console.log('Windows ACL integration requires Windows; not exercised on this platform.'); process.exit(0); }
const require = createRequire(import.meta.url);
const localAppData = process.env.LOCALAPPDATA;
const fixture = await realpath(await mkdtemp(join(tmpdir(), 'orca-kb-native-')));
let checks = 0;
try {
  // Copy only our JS loader and operator receipt, never credentials or native binaries.
  const backend = join(fixture, 'backend'); await mkdir(backend);
  await copyFile(new URL('../backend/windows-security.cjs', import.meta.url), join(backend, 'windows-security.cjs'));
  for (const file of ['verified-image.cjs', 'verify-image.ps1', 'windows-release.cjs']) {
    await copyFile(new URL('../backend/' + file, import.meta.url), join(backend, file));
  }
  process.env.LOCALAPPDATA = fixture;
  const isolated = require(join(backend, 'windows-security.cjs'));
  assert.equal(isolated.receiptPath, join(fixture, 'galiniliev.knowledge', 'windows-security.json'));
  assert.notEqual(isolated.receiptPath, native.receiptPath);
  await mkdir(join(fixture, 'galiniliev.knowledge'));
  // Reproduce setup's protected directory ACL on the synthetic state only.
  execFileSync(join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', 'Set-Acl -LiteralPath $env:KB_TEST_DIR -AclObject (Get-Acl -LiteralPath $env:KB_SOURCE_DIR)'],
    { env: { ...process.env, PSModulePath: join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/Modules'), KB_TEST_DIR: join(fixture, 'galiniliev.knowledge'), KB_SOURCE_DIR: join(localAppData, 'galiniliev.knowledge') } });
  assert.throws(() => isolated.requireWindowsSecurity(), /Trusted Windows ACL support is unavailable/); checks++;
  await mkdir(join(backend, 'dist')); await mkdir(join(backend, 'runtime'));
  await copyFile(new URL('../backend/dist/engine.cjs', import.meta.url), join(backend, 'dist/engine.cjs'));
  await copyFile(new URL('../backend/runtime/knowledge-files.mjs', import.meta.url), join(backend, 'runtime/knowledge-files.mjs'));
  await copyFile(new URL('../stock-store.cjs', import.meta.url), join(fixture, 'stock-store.cjs'));
  const missingProfile = join(fixture, 'must-not-be-created');
  assert.throws(() => execFileSync(process.execPath, ['-e', 'require(process.argv[1]).createStockStore(process.argv[2])', join(fixture, 'stock-store.cjs'), missingProfile], { stdio: 'pipe', windowsHide: true }), /Command failed/);
  await assert.rejects((await import('node:fs/promises')).lstat(missingProfile), { code: 'ENOENT' }); checks++;
  const original = JSON.parse(await readFile(native.receiptPath, 'utf8'));
  await writeFile(isolated.receiptPath, JSON.stringify({ ...original, manifestSha256: '0'.repeat(64) }));
  assert.throws(() => isolated.requireWindowsSecurity(), /Trusted Windows ACL support is unavailable/); checks++;
  assert.throws(() => isolated.requireWindowsSecurity(), /package\.json does not match the approved receipt/); checks++;
  await writeFile(isolated.receiptPath, JSON.stringify({ ...original, installation: '..' }));
  assert.throws(() => isolated.requireWindowsSecurity(), /Trusted Windows ACL support is unavailable/); checks++;
  await writeFile(isolated.receiptPath, JSON.stringify({ ...original, orcaSha256: '0'.repeat(64) }));
  assert.throws(() => isolated.requireWindowsSecurity(), /Trusted Windows ACL support is unavailable/); checks++;
  assert.throws(() => isolated.requireWindowsSecurity(), /Orca\.exe does not match the approved receipt/); checks++;
  await writeFile(isolated.receiptPath, JSON.stringify({ ...original, nativeSha256: '0'.repeat(64) }));
  const security = isolated.requireWindowsSecurity(); assert(security.addon); checks++;
  const registry = join(fixture, 'registry'); isolated.secureRegistry(registry, true);
  const dacl = security.addon.getDaclAces(registry); assert.equal(dacl.protected, true);
  const allowed = new Set([security.userSid, 'S-1-5-18', 'S-1-5-32-544']);
  assert(dacl.aces.filter(a => a.type === 0).every(a => allowed.has(a.sid))); checks++;
  await writeFile(join(registry, 'registry.sqlite'), 'synthetic database placeholder');
  isolated.secureRegistry(registry); checks++;
  // Only synthetic fixture ACLs are deliberately broadened, never profile/bot/corpus ACLs.
  security.addon.setDaclSddl(registry, `D:P(A;OICI;FA;;;WD)(A;OICI;FA;;;${security.userSid})`);
  assert.throws(() => isolated.secureRegistry(registry), /ACL changed/); checks++;
  native.protectDirectory(security, registry);
  security.addon.setDaclSddl(join(registry, 'registry.sqlite'), `D:P(A;;FA;;;WD)(A;;FA;;;${security.userSid})`);
  assert.throws(() => isolated.secureRegistry(registry), /file ACL changed/); checks++;
  console.log(`Windows ACL/native: ${checks} checks passed; missing/tampered/untrusted receipts fail closed and broad directory/file ACLs are refused.`);
} finally { process.env.LOCALAPPDATA = localAppData; await rm(fixture, { recursive: true, force: true }); }
