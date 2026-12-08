import assert from "node:assert/strict";
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import engine from "../backend/dist/engine.cjs";

const fixture = await realpath(await mkdtemp(join(tmpdir(), "orca-kb-browse-")));
const root = join(fixture, "vault");
try {
  await mkdir(join(root, "private"), { recursive: true });
  await mkdir(join(root, "guides"));
  await writeFile(join(fixture, "outside.md"), "outside the vault");
  await writeFile(join(root, "private", "page.md"), "managed record");
  await writeFile(join(root, "guides", "setup.md"), "existing document");
  await symlink(fixture, join(root, "linked"), "junction");

  const browser = engine.listFolderDocuments;
  const { records } = await browser(root, { offset: 0 }, new AbortController().signal);
  assert.deepEqual(
    records.map(({ path }) => path),
    ["guides/setup.md"],
  );
  const preview = (path) => engine.previewFolderDocument(root, path);
  assert.equal((await preview("guides/setup.md")).record.body, "existing document");
  for (const path of [
    "../outside.md",
    "linked/outside.md",
    "private/page.md",
    "private./page.md",
  ]) {
    await assert.rejects(preview(path));
  }
} finally {
  await rm(fixture, { recursive: true, force: true });
}
