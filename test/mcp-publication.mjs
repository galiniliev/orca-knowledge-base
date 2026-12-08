import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const checkout = process.argv[2];
if (!checkout)
  throw new Error("Usage: node test/mcp-publication.mjs /path/to/orca-integration-checkout");
const require = createRequire(resolve(checkout, "package.json"));
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");
const plugin = fileURLToPath(new URL("../", import.meta.url));
const { createStockStore, scope } = require(join(plugin, "stock-store.cjs"));
const root = await realpath(await mkdtemp(join(tmpdir(), "orca-kb-stdio-write-")));
const store = createStockStore(root);
const folder = join(root, "vault");
const clients = [];
const open = async () => {
  const client = new Client({ name: "seeded-check", version: "1.0.0" });
  clients.push(client);
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [join(plugin, "mcp.cjs"), root] }),
  );
  return client;
};
const configure = (folder, expectedRevision, writesEnabled) =>
  store.call({
    operation: "configure",
    input: {
      botId: scope,
      folder,
      create: true,
      expectedRevision,
      requestId: randomUUID(),
      writesEnabled,
    },
  });
const save = (client, input) => client.callTool({ name: "knowledge_save_page", arguments: input });
const read = (client, id) => client.callTool({ name: "knowledge_read", arguments: { id } });
const result = (response) => {
  assert(!response.isError, JSON.stringify(response));
  return JSON.parse(response.content[0].text);
};
const git = (...args) => execFileSync("git", ["-C", folder, ...args], { encoding: "utf8" }).trim();
try {
  const binding = await configure(folder, null, false);
  const a = await open(),
    b = await open();
  assert((await a.listTools()).tools.some((t) => t.name === "knowledge_save_page"));
  const note = {
    requestId: randomUUID(),
    title: "Community garden",
    body: "Use drip irrigation in spring.",
  };
  assert.match((await save(a, note)).content[0].text, /writes are disabled/);
  const enabled = await configure(folder, binding.revision, true);
  const [first, second] = await Promise.all([save(a, note), save(b, note)]);
  const receipt = result(first);
  assert.deepEqual(result(second), receipt);
  assert.equal(receipt.git.state, "committed");
  assert.equal(git("rev-list", "--count", "HEAD"), "1");
  const page = receipt.items[0];
  const shown = result(await read(b, page.id)).record;
  assert.equal(shown.body.trim(), note.body);
  const revision = {
    requestId: randomUUID(),
    id: page.id,
    expectedRevision: page.revision,
    expectedHash: page.hash,
    title: note.title,
    body: "Water weekly in spring.",
  };
  const revised = result(await save(a, revision));
  assert.equal(revised.items[0].revision, 2);
  assert.equal(git("rev-list", "--count", "HEAD"), "2");
  assert.match(git("show", `HEAD~1:private/projects/community-garden.md`), /Use drip irrigation/);
  assert.match(
    (await save(b, { ...revision, requestId: randomUUID() })).content[0].text,
    /Stale Knowledge page/,
  );
  const disabled = await configure(folder, enabled.revision, false);
  assert.match(
    (await save(a, { ...note, requestId: randomUUID() })).content[0].text,
    /writes are disabled/,
  );
  await configure(join(root, "other-vault"), disabled.revision, true);
  assert.match((await read(a, page.id)).content[0].text, /folder changed/);
  assert.equal(git("rev-list", "--count", "HEAD"), "2");
  console.log(
    "MCP save: opt-in, concurrent replay, Git history, edited revision, stale fence, revocation, and binding switch all passed",
  );
} finally {
  await Promise.all(clients.map((client) => client.close()));
  await store.close();
  await rm(root, { recursive: true, force: true });
}
