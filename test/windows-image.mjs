import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import native from '../backend/windows-security.cjs';
import verify from '../backend/verified-image.cjs';

if (process.platform !== 'win32') throw new Error('Requires Windows and signed Orca');
const root = realpathSync(process.argv[2] ?? join(process.env.LOCALAPPDATA, 'Programs/orca'));
const image = join(root, native.binaryRelative);
const fixture = realpathSync(mkdtempSync(join(tmpdir(), 'knowledge-image-')));
const require = createRequire(import.meta.url);
const rejected = (guard, path) => {
  let entered = false;
  assert.throws(() => guard(path, () => { entered = true; }), /authentication/);
  assert.equal(entered, false);
};
try {
  assert.equal(verify(image, () => true), true);
  rejected(verify, join(root, 'Orca.exe')); // Same publisher, different signed program.
  rejected(verify, process.execPath); // Different publisher.
  const dir = join(fixture, 'accepted'); mkdirSync(dir);
  const file = join(dir, 'fixture.node'); writeFileSync(file, 'unsigned');
  rejected(verify, file);
  const link = join(fixture, 'link'); symlinkSync(dir, link, 'junction');
  assert.throws(() => native.regularFile(join(link, 'fixture.node')), /unlinked/);
  const script = readFileSync(new URL('../backend/verify-image.ps1', import.meta.url), 'utf8');
  copyFileSync(new URL('../backend/verified-image.cjs', import.meta.url), join(fixture, 'verified-image.cjs'));
  const isolated = require(join(fixture, 'verified-image.cjs'));
  const policy = text => writeFileSync(join(fixture, 'verify-image.ps1'), text);
  // Compare the same signed input with incompatible expected signed identities.
  for (const [from, to] of [['orca_windows_security.node', 'orca_windows_securitX.node'],
    ['stablyai', 'stablyax'], ['SignPath Foundation', 'Other Foundation']]) {
    policy(script.replaceAll(from, to)); rejected(isolated, image);
  }
  policy("throw 'Verifier unavailable'"); rejected(isolated, image);
  // Exercise only the real handle/pipe lifecycle with inert bytes. No native load.
  policy(script.slice(0, script.indexOf('  $sig =')) + script.slice(script.indexOf('  [Console]::Out')));
  const other = join(fixture, 'other'); writeFileSync(other, 'replacement');
  assert.equal(native.regularFile(file).toString(), 'unsigned');
  assert.throws(() => isolated(file, () => {
    for (const attempt of [() => writeFileSync(file, 'changed'), () => renameSync(other, file),
      () => renameSync(dir, join(fixture, 'moved'))]) assert.throws(attempt, /EPERM|EACCES|EBUSY/);
    throw new Error('synthetic load error');
  }), /synthetic load error/);
  renameSync(other, file);
  assert.equal(native.regularFile(file).toString(), 'replacement');
  console.log('Signed image, identity denials, verifier failure, canonical path locks and cleanup passed');
} finally { rmSync(fixture, { recursive: true, force: true }); }
