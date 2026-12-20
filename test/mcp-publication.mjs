import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { connectStdio } from "./mcp-client.mjs";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const checkout = process.argv[2];

const require = createRequire(import.meta.url);
const sdkRequire = checkout ? createRequire(resolve(checkout, "package.json")) : undefined;
const Client = sdkRequire?.("@modelcontextprotocol/sdk/client/index.js").Client;
const StdioClientTransport = sdkRequire?.("@modelcontextprotocol/sdk/client/stdio.js").StdioClientTransport;
const plugin = fileURLToPath(new URL("../", import.meta.url));
const { createStockStore, scope } = require(join(plugin, "stock-store.cjs"));
const root = await realpath(await mkdtemp(join(tmpdir(), "orca-kb-stdio-write-")));
const store = createStockStore(root);
const botId = "36d81788-40d1-4c62-a780-91b3c51229af";
const otherBotId = "57f89428-92f2-4ec8-a952-83d545768b4e";
const botStore = createStockStore(root, botId);
const otherBotStore = createStockStore(root, otherBotId);
const folder = join(root, "vault");
const clients = [];
const open = async (botId, shared = false, fileVault, profile = root) => {
  const options = {
      command: process.execPath,
      args: [
        join(plugin, "mcp.cjs"),
        profile,
        ...(botId ? ["--bot", botId] : []),
        ...(shared ? ["--shared"] : []),
        ...(fileVault ? ["--read-files", fileVault] : []),
      ],
  };
  const client = Client ? new Client({ name: "seeded-check", version: "1.0.0" }) : await connectStdio(options);
  clients.push(client);
  if (Client) await client.connect(new StdioClientTransport(options));
  return client;
};
const configureStore = (store, botId, folder, expectedRevision, writesEnabled) =>
  store.call({
    operation: "configure",
    input: {
      botId,
      folder,
      create: true,
      expectedRevision,
      requestId: randomUUID(),
      writesEnabled,
    },
  });
const configure = (...args) => configureStore(store, scope, ...args);
const save = (client, input) => client.callTool({ name: "knowledge_save_page", arguments: input });
const read = (client, id) => client.callTool({ name: "knowledge_read", arguments: { id } });
const result = (response) => {
  assert(!response.isError, JSON.stringify(response));
  return JSON.parse(response.content[0].text);
};
const git = (...args) => execFileSync("git", ["-C", folder, ...args], { encoding: "utf8" }).trim();
try {
  const binding = await configure(folder, null, false);
  const a = await open(botId, true),
    b = await open(otherBotId, true);
  const retry = await open(botId, true);
  assert((await a.listTools()).tools.some((t) => t.name === "knowledge_save_page"));
  const status = () => a.callTool({ name: "knowledge_status", arguments: {} }).then(result);
  const initialStatus = await status();
  assert.deepEqual(Object.keys(initialStatus).sort(), [
    "available",
    "counts",
    "coverage",
    "ontologyFingerprint",
    "writesEnabled",
  ]);
  assert.equal(initialStatus.writesEnabled, false);
  const note = {
    requestId: randomUUID(),
    title: "Community garden",
    body: "Use drip irrigation in spring.",
  };
  assert.match((await save(a, note)).content[0].text, /writes are disabled/);
  const enabled = await configure(folder, binding.revision, true);
  assert.equal((await status()).writesEnabled, true);
  const [first, second] = await Promise.all([save(a, note), save(retry, note)]);
  const receipt = result(first);
  assert.deepEqual(result(second), receipt);
  assert.equal(receipt.git.state, "committed");
  assert.equal(git("rev-list", "--count", "HEAD"), "1");
  assert.match(
    git("show", "HEAD:private/projects/community-garden.md"),
    new RegExp(`writtenByAgentId: ${botId}`),
  );
  assert.match((await save(b, note)).content[0].text, /different input or authority/);
  const page = receipt.items[0];
  const call = (name, args) => b.callTool({ name, arguments: args }).then(result);
  const lookup = await call("knowledge_lookup", { query: "  COMMUNITY GARDEN  " });
  assert.equal(lookup.state, "found");
  assert.equal(lookup.records[0].id, page.id);
  const inventory = await call("knowledge_records", { kind: "page", type: "project" });
  assert.deepEqual(
    inventory.records.map(({ id }) => id),
    [page.id],
  );
  assert.equal((await call("knowledge_records", { kind: "claim" })).total, 0);
  assert.equal((await call("knowledge_connections", { id: page.id, direction: "links" })).total, 0);
  const invalidRange = await b.callTool({
    name: "knowledge_timeline",
    arguments: { since: "2026-02-31" },
  });
  assert(invalidRange.isError, JSON.stringify(invalidRange));
  assert.match(invalidRange.content[0].text, /real YYYY-MM-DD/);
  const shown = result(await read(b, page.id)).record;
  assert.equal(shown.body.trim(), note.body);
  const recorded = shown.metadata.recorded_at;
  const timeline = await call("knowledge_timeline", {
    timeField: "recorded_at",
    since: recorded,
    until: recorded,
  });
  assert.deepEqual(
    timeline.items.map(({ record }) => record.id),
    [page.id],
  );
  const revision = {
    requestId: randomUUID(),
    id: page.id,
    expectedRevision: page.revision,
    expectedHash: page.hash,
    start: 0,
    end: "Use drip irrigation".length,
    replacement: "Water weekly",
  };
  const revised = await call("knowledge_edit_body", revision);
  assert.equal(revised.items[0].revision, 2);
  assert.equal(git("rev-list", "--count", "HEAD"), "2");
  assert.match(git("show", `HEAD~1:private/projects/community-garden.md`), /Use drip irrigation/);
  assert.match(
    git("show", "HEAD:private/projects/community-garden.md"),
    new RegExp(`writtenByAgentId: ${otherBotId}`),
  );
  const edited = result(await read(a, page.id)).record;
  assert.equal(edited.title, note.title);
  assert.equal(edited.body.trim(), "Water weekly in spring.");
  const verified = await call("knowledge_verify", {
    records: [{ id: page.id, expectedRevision: 2, expectedHash: edited.hash }],
  });
  assert.equal(verified.passed, 1);
  const stale = await call("knowledge_verify", {
    records: [{ id: page.id, expectedRevision: page.revision, expectedHash: page.hash }],
  });
  assert.equal(stale.failed, 1);
  assert.deepEqual(
    stale.problems.map(({ code }) => code).sort(),
    ["hash-mismatch", "revision-mismatch"],
  );
  const history = await call("knowledge_history", { id: page.id });
  assert.deepEqual(
    history.receipts.map(({ agentId, operation }) => [agentId, operation]),
    [
      [otherBotId, "edit_body"],
      [botId, "save_page"],
    ],
  );
  assert.match(
    (
      await a.callTool({
        name: "knowledge_edit_body",
        arguments: { ...revision, requestId: randomUUID() },
      })
    ).content[0].text,
    /unavailable or changed/,
  );
  const disabled = await configure(folder, enabled.revision, false);
  assert.match(
    (await save(a, { ...note, requestId: randomUUID() })).content[0].text,
    /writes are disabled/,
  );
  const excerpt = "We decided to seed native flowers in the community garden.";
  const claim = {
    requestId: randomUUID(),
    attribution: "Seeded user message",
    excerpt,
    items: [{ text: excerpt, kind: "decision", origin: "source", subject: note.title }],
  };
  const remember = (client) => client.callTool({ name: "knowledge_remember", arguments: claim });
  assert.match((await remember(a)).content[0].text, /writes are disabled/);
  const restored = await configure(folder, disabled.revision, true);
  const remembered = result(await remember(a));
  assert.equal(remembered.git.state, "committed");
  assert.deepEqual(result(await remember(a)), remembered);
  const claimId = remembered.items[0].id;
  const observedClaim = result(await read(b, claimId)).record;
  assert.equal(observedClaim.metadata.writtenByAgentId, botId);
  assert.deepEqual(observedClaim.metadata.entities, [page.id]);
  const evidence = await call("knowledge_evidence", {
    id: claimId,
    expectedHash: observedClaim.hash,
    evidenceIndex: 0,
  });
  assert(JSON.stringify(evidence).includes(excerpt), JSON.stringify(evidence));
  await configure(join(root, "other-vault"), restored.revision, true);
  assert.match((await read(a, page.id)).content[0].text, /folder changed/);
  assert.equal(git("rev-list", "--count", "HEAD"), "3");
  const botFolder = join(root, "bot-vault");
  await configureStore(botStore, botId, botFolder, null, true);
  const browseOnly = await configureStore(otherBotStore, otherBotId, botFolder, null, true);
  assert.equal(browseOnly.browseOnly, true);
  assert.equal(browseOnly.writesEnabled, false);
  await assert.rejects(otherBotStore.query({ operation: "records" }), /browsing only/);
  await mkdir(join(botFolder, "guides"));
  await mkdir(join(botFolder, "conversations", "hidden"), { recursive: true });
  await writeFile(join(botFolder, "guides", "replay.md"), "Read the replay before removing the live check.");
  await writeFile(join(botFolder, "conversations", "hidden", "note.md"), "Not in the file grant.");
  // A Windows junction exercises a real reparse-point escape without requiring the
  // SeCreateSymbolicLinkPrivilege needed for file symlinks. POSIX keeps the file-link case.
  const linkedPath = process.platform === "win32" ? "linked/note.md" : "linked.md";
  await symlink(
    join(botFolder, "conversations", "hidden", ...(process.platform === "win32" ? [] : ["note.md"])),
    join(botFolder, process.platform === "win32" ? "linked" : "linked.md"),
    process.platform === "win32" ? "junction" : "file",
  );
  const fileClient = await open(otherBotId, false, browseOnly.vaultId);
  const fileCall = (name, args = {}) => fileClient.callTool({ name, arguments: args });
  assert.deepEqual((await fileClient.listTools()).tools.map(({ name }) => name).sort(), [
    "knowledge_find_files", "knowledge_read_file", "knowledge_search", "knowledge_status",
  ]);
  assert.equal(result(await fileCall("knowledge_status")).writesEnabled, false);
  assert.deepEqual(result(await fileCall("knowledge_find_files", { query: "replay" })).entries, [
    { path: "guides", folder: true },
  ]);
  assert.equal(result(await fileCall("knowledge_read_file", { path: "guides/replay.md" })).text,
    "Read the replay before removing the live check.");
  for (const path of ["conversations/hidden/note.md", linkedPath, "../outside.md"]) {
    assert((await fileCall("knowledge_read_file", { path })).isError);
  }
  await configureStore(
    otherBotStore,
    otherBotId,
    join(root, "other-bot-vault"),
    browseOnly.revision,
    false,
  );
  assert((await fileCall("knowledge_status")).isError);
  const staleFileClient = await open(otherBotId, false, browseOnly.vaultId);
  assert((await staleFileClient.callTool({ name: "knowledge_status", arguments: {} })).isError);
  const botClient = await open(botId);
  const otherBotClient = await open(otherBotId);
  const profileClient = await open();
  const botPage = result(await save(botClient, note)).items[0];
  assert.equal(result(await read(botClient, botPage.id)).record.body.trim(), note.body);
  for (const client of [otherBotClient, profileClient]) {
    const denied = await read(client, botPage.id);
    assert(denied.isError, JSON.stringify(denied));
    assert(!denied.content[0].text.includes(note.body));
    const checked = result(
      await client.callTool({
        name: "knowledge_verify",
        arguments: { records: [{ id: botPage.id }] },
      }),
    );
    assert.deepEqual(checked.problems, [{ id: botPage.id, code: "unavailable" }]);
  }
  const invalidOverride = await otherBotClient.callTool({
    name: "knowledge_save_page",
    arguments: { ...note, botId },
  });
  assert(invalidOverride.isError, JSON.stringify(invalidOverride));
  assert.match(invalidOverride.content[0].text, /unrecognized key|invalid arguments/i);

  const sharedBrowse = await configure(botFolder, restored.revision + 1, false);
  assert.equal(sharedBrowse.browseOnly, true);
  const profileAlias = join(root, "profile-alias");
  await symlink(root, profileAlias, "junction");
  const sharedFileClients = await Promise.all(
    [botId, otherBotId].map((id) => open(id, true, sharedBrowse.vaultId, profileAlias)),
  );
  const search = (client, query) => client.callTool({ name: "knowledge_search", arguments: { query } });
  for (const client of sharedFileClients) {
    const response = await client.callTool({
      name: "knowledge_read_file", arguments: { path: "guides/replay.md" },
    });
    assert.equal(result(response).text, "Read the replay before removing the live check.");
    assert.deepEqual(result(await search(client, "removing check")).records.map(({ path }) => path), ["guides/replay.md"]);
    assert.equal(result(await search(client, "file grant")).total, 0);
  }

  // A shared vault ID must not authorize reads through a different, dedicated binding.
  const wrongScope = await open(otherBotId, false, sharedBrowse.vaultId, profileAlias);
  const deniedSearch = await search(wrongScope, "removing check");
  assert(deniedSearch.isError);
  assert.match(deniedSearch.content[0].text, /authorized read-only vault is not connected/);

  const updatedGuide = "Require a fresh runner receipt before retiring the replay gate.";
  await writeFile(join(botFolder, "guides", "replay.md"), updatedGuide);
  for (const client of sharedFileClients) {
    assert.equal(result(await search(client, "removing check")).total, 0);
    assert.deepEqual(result(await search(client, "runner receipt")).records.map(({ path }) => path), ["guides/replay.md"]);
    assert.equal(result(await client.callTool({
      name: "knowledge_read_file", arguments: { path: "guides/replay.md" },
    })).text, updatedGuide);
  }

  const importedFolder = join(root, "imported-vault");
  await configure(importedFolder, sharedBrowse.revision, false);
  const guide = "Read the replay before removing the live check. See [source](missing.md).";
  await writeFile(join(botFolder, "guides", "links.md"),
    Array.from({ length: 160 }, (_, i) => `[source](missing-${i}-${"x".repeat(125)}.md)`).join("\n"));
  await writeFile(join(botFolder, "guides", "replay.md"), guide);
  const runImport = () => execFileSync(process.execPath, [
    join(plugin, "import.mjs"), "--profile", root, "--from", botFolder, "--into", importedFolder,
  ]);
  runImport();
  runImport();
  assert.equal(
    execFileSync("git", ["-C", importedFolder, "rev-list", "--count", "HEAD"], {
      encoding: "utf8",
    }).trim(),
    "3", // The original managed page, link fixture and guide, each imported exactly once.
  );
  for (const id of [botId, otherBotId]) {
    const client = await open(id, true);
    const status = result(await client.callTool({ name: "knowledge_status", arguments: {} }));
    assert.deepEqual(status.coverage, { complete: false });
    const found = result(await client.callTool({
      name: "knowledge_search", arguments: { query: "removing the live check" },
    }));
    assert.equal(found.records.length, 1);
    const { record } = result(await read(client, found.records[0].id));
    assert.equal(record.body, guide);
    assert.equal(record.metadata.imported_from.path, "guides/replay.md");
    assert((await save(client, note)).isError);
  }

  console.log(
    "MCP: shared edits, scoped retrieval and verification, evidence-backed remember, opt-in writes, Git history, replay, revocation, dedicated bot separation, and explicit read-only files passed",
  );
} finally {
  await Promise.all(clients.map((client) => client.close()));
  await Promise.all([store.close(), botStore.close(), otherBotStore.close()]);
  await rm(root, { recursive: true, force: true });
}
