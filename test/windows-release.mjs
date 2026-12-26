import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import native from '../backend/windows-security.cjs';
import verify from '../backend/verified-image.cjs';
import release from '../backend/windows-release.cjs';

if (process.platform !== 'win32') throw new Error('Requires Windows and an installed, signed release');
const { installation } = JSON.parse(readFileSync(native.receiptPath));
const installer = join(installation, '../../orca-updater/installer.exe');
const names = ['Orca.exe', 'resources/app.asar', native.binaryRelative, native.manifestRelative];
const [hostPath, asar, image, manifest] = names.map(name => join(installation, name));
const fixture = mkdtempSync(join(tmpdir(), 'kb-release-'));
const floor = join(fixture, 'accepted-release.json');
const paths = { hostPath, asar, image, manifest, installer, receipt: native.receiptPath, floor };
const before = readFileSync(native.receiptPath);
try {
  const ps = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0');
  execFileSync(join(ps, 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command',
    'Set-Acl -LiteralPath $env:KB_TEST_DIR -AclObject (Get-Acl -LiteralPath $env:KB_SOURCE_DIR)'],
    { env: { ...process.env, PSModulePath: join(ps, 'Modules'), KB_TEST_DIR: fixture, KB_SOURCE_DIR: dirname(native.receiptPath) } });
  assert.equal(verify(image, () => true, paths), true, 'Unchanged inputs must reach the guarded callback');
  const bytes = readFileSync(installer);
  const { version, archive } = release.inspect(bytes);
  const hashes = [...names.map(n => native.digest(join(installation, n))), native.digest(installer)];
  const current = { format: 1, version, hashes };
  assert.equal(release.authorize(current, current), true);
  assert.throws(() => release.authorize({ ...current, version: [1,4,322] }), /bootstrap/);
  assert.throws(() => release.authorize(current, null), /high-water/);
  const higher = { ...current, version: [version[0]+1,0,0] };
  assert.throws(() => release.authorize(current, higher), /rollback/);
  for (let i = 0; i < hashes.length; i++) {
    const changed = hashes.with(i, '0'.repeat(64));
    assert.throws(() => release.authorize({ ...current, hashes: changed }, current), /substitution/);
  }
  assert.equal(release.authorize({ ...higher, hashes: hashes.with(2, '1'.repeat(64)).with(3, '2'.repeat(64)) }, current), false,
    'A higher release with new native and manifest must qualify its complete archive, not use cached approval');
  const missing = join(fixture, 'missing.exe');
  const deny = candidate => {
    let entered = false;
    assert.throws(() => verify(image, () => { entered = true; }, candidate), /authentication/);
    assert.equal(entered, false); assert.equal(existsSync(floor), false);
  };
  deny({ ...paths, installer: missing });
  deny({ ...paths, hostPath: image });
  const corrupt = join(fixture, 'changed.exe');
  const hostBytes = readFileSync(hostPath);
  const pe = hostBytes.readUInt32LE(60);
  const firstSection = pe + 24 + hostBytes.readUInt16LE(pe + 20);
  const code = hostBytes.readUInt32LE(firstSection + 20);
  assert.ok(code > 0 && code < hostBytes.length && (hostBytes.readUInt32LE(firstSection + 36) & 0x20000000));
  hostBytes[code] ^= 1; writeFileSync(corrupt, hostBytes);
  deny({ ...paths, hostPath: corrupt });
  for (const offset of [bytes.indexOf('VS_VERSION_INFO', 'utf16le') + 56, archive.byteOffset - bytes.byteOffset + 32]) {
    bytes[offset] ^= 1; writeFileSync(corrupt, bytes); bytes[offset] ^= 1;
    deny({ ...paths, installer: corrupt });
  }
  // Exercise mixed evidence at the archive comparison, not just the floor check.
  assert.throws(() => release.checkMembers(archive, fixture, names, hashes.with(3, '0'.repeat(64))), /mixed .*package.json/);
  assert.deepEqual(readFileSync(native.receiptPath), before);
  console.log('Windows release: missing installer, wrong host, changed version/archive and mixed package denied; synthetic floor, rollback and update decisions passed');
} finally {
  rmSync(fixture, { recursive: true, force: true });
}
