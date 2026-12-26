// Called only inside the Windows image guard, with the installer, installed
// files and receipt locked, and exclusive ownership of the release-state gate.
const fs = require('node:fs');
const { join, dirname } = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const minimum = [1, 4, 323];
const sha = data => createHash('sha256').update(data).digest('hex');
function check(ok, why) { if (!ok) throw new Error(`Windows release: ${why}`); }
function compare(a, b) {
  for (const v of [a, b]) check(Array.isArray(v) && v.length === 3 &&
    v.every(x => Number.isInteger(x) && x >= 0 && x <= 65535), 'invalid version');
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}
function authorize(next, previous) {
  check(compare(next.version, minimum) >= 0, 'below bootstrap');
  if (previous === undefined) return false;
  check(previous?.format === 1 && Array.isArray(previous.hashes) && previous.hashes.length === 5 &&
    previous.hashes.every(x => /^[a-f0-9]{64}$/.test(x)), 'invalid high-water record');
  const change = compare(next.version, previous.version);
  check(change >= 0, 'rollback');
  check(compare(previous.version, minimum) >= 0, 'invalid stored floor');
  if (change) return false;
  check(next.hashes.every((x, i) => x === previous.hashes[i]), 'same-version substitution');
  return true;
}
// The guard has already authenticated a contiguous PE32 byte range. Consume
// only a unique fixed product version in .rsrc and a bounded 7z within it.
function inspect(bytes) {
  const pe = bytes.readUInt32LE(60), end = bytes.readUInt32LE(pe + 152);
  const start = pe + 24 + bytes.readUInt16LE(pe + 20);
  let resource, last = bytes.readUInt32LE(pe + 84);
  check(pe >= 64 && start + 40 * bytes.readUInt16LE(pe + 6) <= last, 'bad headers');
  for (let i = 0; i < bytes.readUInt16LE(pe + 6); i++) {
    const section = start + 40 * i, size = bytes.readUInt32LE(section + 16);
    if (!size) continue;
    check(bytes.readUInt32LE(section + 20) === last && last + size <= end, 'bad section bounds');
    if (bytes.toString('ascii', section, section + 5) === '.rsrc') {
      check(!resource, 'ambiguous resources'); resource = bytes.subarray(last, last + size);
    }
    last += size;
  }
  const marker = Buffer.from('VS_VERSION_INFO\0', 'utf16le');
  const index = resource.indexOf(marker), fixed = (index + marker.length + 3) & ~3;
  check(index >= 0 && index === resource.lastIndexOf(marker) && resource.readUInt32LE(fixed) === 0xfeef04bd &&
    resource.readUInt16LE(fixed + 20) === 0, 'unknown version resource');
  const version = [18, 16, 22].map(offset => resource.readUInt16LE(fixed + offset));
  const overlay = bytes.subarray(last, end), magic = Buffer.from('377abcaf271c','hex');
  const at = overlay.indexOf(magic);
  check(at >= 0 && overlay.lastIndexOf(magic) === at, 'ambiguous archive');
  const limit = BigInt(at + 32) + overlay.readBigUInt64LE(at + 12) + overlay.readBigUInt64LE(at + 20);
  check(limit <= BigInt(overlay.length), 'unbound archive');
  return { version, archive: overlay.subarray(at, Number(limit)) };
}
function checkMembers(archive, dir, names, hashes) {
  // System tar needs a seekable 7z. Never execute an installer, unpack paths,
  // or let an archive reader interpret unsigned PE padding as a second archive.
  const file = join(dir, `${randomUUID()}.7z`);
  const tar = join(process.env.SystemRoot, 'System32', 'tar.exe');
  const run = flags => execFileSync(tar, [flags, file, ...names], {
    windowsHide: true, timeout: 25000, maxBuffer: 512 * 1024 * 1024,
    env: { SystemRoot: process.env.SystemRoot }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    fs.writeFileSync(file, archive, { flag: 'wx' });
    const lines = run('-tvf').toString().trimEnd().split(/\r?\n/);
    const seen = new Set();
    const members = lines.map(line => {
      const fields = line.trim().split(/\s+/), name = fields.at(-1), size = Number(fields[4]);
      check(line.startsWith('-') && names.includes(name) && !seen.has(name) && Number.isSafeInteger(size) && size > 0, 'invalid member');
      seen.add(name); return { size, name };
    });
    check(seen.size === names.length, 'missing member');
    const payload = run('-xOf');
    let offset = 0;
    for (const { size, name } of members) {
      check(sha(payload.subarray(offset, offset + size)) === hashes[names.indexOf(name)], `mixed ${name}`);
      offset += size;
    }
    check(offset === payload.length, 'unexpected member data');
  } finally { fs.rmSync(file, { force: true }); }
}
function qualify(paths, names, digest, regularFile, assertHeld) {
  const bytes = regularFile(paths.installer, 512 * 1024 * 1024);
  const { version, archive } = inspect(bytes);
  const hashes = [paths.hostPath, paths.asar, paths.image, paths.manifest].map(path => digest(path));
  const next = { format: 1, version, hashes: [...hashes, sha(bytes)] };
  let previous;
  try { previous = JSON.parse(regularFile(paths.floor, 4096)); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (authorize(next, previous)) return next;
  checkMembers(archive, dirname(paths.floor), names, hashes);
  const temporary = `${paths.floor}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(next) + '\n', { flag: 'wx', flush: true });
    assertHeld();
    fs.renameSync(temporary, paths.floor);
  } finally { fs.rmSync(temporary, { force: true }); }
  return next;
}
module.exports = { qualify, inspect, authorize, checkMembers };
