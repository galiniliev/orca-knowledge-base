import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import stock from "../stock-store.cjs";
import activate, { deactivate } from "../worker.mjs";

const fixture = await realpath(await mkdtemp(join(tmpdir(), "orca-kb-existing-")));
const profile = join(fixture, "profile");
const folder = join(fixture, "vault");
const vaultId = randomUUID();
const manifest = JSON.stringify({
  format: "knowledge-vault-v2",
  vaultId,
  generation: 899,
  publicationId: randomUUID(),
});
const managed = "A previously published page.";
const handlers = new Map();
const signal = new AbortController().signal;
const request = (name, input) => handlers.get(`knowledge.${name}`)(input, { signal });
const store = stock.createStockStore(profile);
const orca = {
  panels: { handle: (name, handler) => handlers.set(name, handler) },
  host: {
    call: async (name) => {
      assert.equal(name, "workspace.list");
      return { workspaces: [] };
    },
  },
};
try {
  process.env.ORCA_USER_DATA_PATH = profile;
  await mkdir(join(folder, "private", "artifacts"), { recursive: true });
  await mkdir(join(folder, "conversations", "hidden"), { recursive: true });
  await writeFile(join(folder, "vault.json"), manifest);
  await writeFile(join(folder, "private", "page.md"), managed);
  await writeFile(join(folder, "private", "artifacts", "source.md"), "Not in the file list");
  await writeFile(join(folder, "conversations", "hidden", "page.md"), "Not in this scope");
  activate(orca);
  const input = { folder, create: false, expectedRevision: null };
  const bound = await request("configure", {
    ...input,
    requestId: randomUUID(),
    writesEnabled: true,
  });
  assert.equal(bound.vaultId, vaultId);
  assert.equal(bound.browseOnly, true);
  assert.equal(bound.writesEnabled, false);
  const resaved = await request("configure", {
    ...input,
    expectedRevision: bound.revision,
    requestId: randomUUID(),
    writesEnabled: true,
  });
  assert.equal(resaved.browseOnly, true);
  assert.equal(resaved.writesEnabled, false);
  const stamp = { vaultId, revision: resaved.revision };
  await deactivate();
  activate(orca);
  assert.deepEqual(await request("files", { ...stamp, directory: "" }), [
    { path: "private", folder: true },
  ]);
  assert.deepEqual(await request("files", { ...stamp, directory: "private" }), [
    { path: "private/page.md", folder: false },
  ]);
  await assert.rejects(request("files", { ...stamp, directory: "private/artifacts" }));
  await assert.rejects(request("files", { ...stamp, directory: "", revision: stamp.revision + 1 }));
  assert.deepEqual(await request("openFile", { ...stamp, path: "private/page.md" }), {
    opened: false,
    reason: "no-workspace",
  });
  await assert.rejects(request("openFile", { ...stamp, path: "conversations/hidden/page.md" }));
  await assert.rejects(request("openFile", { ...stamp, path: "private/artifacts/source.md" }));
  const listed = await request("recordFolder", { ...stamp, directory: "private", query: "" });
  assert.deepEqual(listed.entries.map(({ path }) => path), ["private/page.md"]);
  await assert.rejects(request("recordFolder", { ...stamp, directory: "conversations", query: "" }));
  await assert.rejects(store.query({ operation: "records" }), /browsing only/);
  await assert.rejects(store.savePage({}), /writes are disabled/);
  assert.equal(await readFile(join(folder, "vault.json"), "utf8"), manifest);
  assert.equal(await readFile(join(folder, "private", "page.md"), "utf8"), managed);
  assert(!(await readdir(join(profile, "plugin-knowledge"))).includes("stores"));
  console.log(
    "Existing vault: read-only connection persisted; vault content and journal untouched.",
  );
} finally {
  await store.close();
  await deactivate();
  await rm(fixture, { recursive: true, force: true });
}
