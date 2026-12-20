import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, writeFile, rm, rename, link, symlink, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { lstat } from 'node:fs/promises';
import native from '../backend/windows-security.cjs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { readKnowledgeFile, iterateKnowledgeFile, knowledgeFileVersion, readKnowledgeTextWindow } from '../backend/runtime/knowledge-files.mjs';
const fixture = await realpath(await mkdtemp(join(tmpdir(), 'orca-kb-read-identity-')));
const root = join(fixture, 'vault'); await mkdir(root);
let checks = 0;
try {
  for (let i = 0; i < 128; i++) {
    const name = `immediate-${i}.md`, text = `Newly written Windows file ${i}.`;
    await writeFile(join(root, name), text);
    assert.equal((await readKnowledgeFile(root, name, 1024)).toString(), text);
    const version = await knowledgeFileVersion(root, name);
    const chunks = [];
    for await (const chunk of iterateKnowledgeFile(root, name, 1024, { expectedVersion: version, chunkBytes: 4 })) chunks.push(Buffer.from(chunk));
    assert.equal(Buffer.concat(chunks).toString(), text); checks += 2;
  }
  await writeFile(join(root, 'pinned.md'), 'before');
  const version = await knowledgeFileVersion(root, 'pinned.md');
  await writeFile(join(root, 'pinned.md'), 'after is different');
  await assert.rejects(async () => { for await (const _ of iterateKnowledgeFile(root, 'pinned.md', 1024, { expectedVersion: version })) assert.fail('Changed pinned read yielded bytes'); }, /changed before reading/); checks++;
  if (process.platform === 'win32') {
    await writeFile(join(root, 'ctime-pinned.md'), 'same bytes');
    const pinned = await knowledgeFileVersion(root, 'ctime-pinned.md');
    const before = await lstat(join(root, 'ctime-pinned.md'), { bigint: true });
    const security = native.requireWindowsSecurity();
    security.addon.setDaclSddl(join(root, 'ctime-pinned.md'), `D:P(A;;FA;;;S-1-5-18)(A;;FA;;;S-1-5-32-544)(A;;FA;;;${security.userSid})`);
    const after = await lstat(join(root, 'ctime-pinned.md'), { bigint: true });
    assert.equal(after.mtimeNs, before.mtimeNs); assert.notEqual(after.ctimeNs, before.ctimeNs);
    await assert.rejects(async () => { for await (const _ of iterateKnowledgeFile(root, 'ctime-pinned.md', 1024, { expectedVersion: pinned })) assert.fail('Ctime-pinned read yielded bytes'); }, /changed before reading/); checks++;
  }
  async function mutation(name, action) {
    await writeFile(join(root, name), 'first second third fourth');
    const iterator = iterateKnowledgeFile(root, name, 1024, { chunkBytes: 4 });
    assert.equal((await iterator.next()).done, false);
    try {
      await action(join(root, name));
      await assert.rejects(async () => { while (!(await iterator.next()).done) {} }, /changed during read/); checks++;
    } finally { await iterator.return(); }
  }
  await mutation('in-place.md', async p => { await writeFile(p, 'FIRST SECOND THIRD FOURTH'); await utimes(p, new Date(0), new Date(0)); });
  await mutation('replaced.md', async p => { await rename(p, p + '.old'); await writeFile(p, 'first second third fourth'); });
  await writeFile(join(root, 'linked.md'), 'hardlink'); await link(join(root, 'linked.md'), join(fixture, 'outside-link.md'));
  await assert.rejects(readKnowledgeFile(root, 'linked.md', 1024), /regular files without symbolic or hard links/); checks++;
  await symlink(fixture, join(root, 'junction'), 'junction');
  await assert.rejects(readKnowledgeFile(root, 'junction/outside-link.md', 1024), /Unsafe knowledge directory/); checks++;
  for (const path of ['../outside.md', 'C:/outside.md', 'guides\\outside.md']) { await assert.rejects(readKnowledgeFile(root, path, 1024), /Unsafe knowledge path/); checks++; }
  await assert.rejects(readKnowledgeFile(root, 'pinned.md', 2), /byte limit/); checks++;
  await assert.rejects(readKnowledgeFile(root, 'pinned.md', -1), /byte limit/); checks++;
  await assert.rejects(readKnowledgeTextWindow(root, 'pinned.md', createHash('sha256').update('wrong').digest('hex'), 0, 100), /hash mismatch/); checks++;
  console.log(`File identity: ${checks} checks passed, including 128 immediate reads and pinned reads, mid-read mutations, replacement, links, traversal and hash/size guards.`);
} finally { await rm(fixture, { recursive: true, force: true }); }
