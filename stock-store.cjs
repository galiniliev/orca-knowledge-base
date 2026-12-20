const { join, resolve } = require("node:path");
const { existsSync, realpathSync } = require("node:fs");
const {
  KnowledgeWorkerService,
  withFileTransactionLock,
  assertBrowseVault,
  listFolderRecords,
  searchFolderText,
  readFolderDocument,
} = require("./backend/dist/engine.cjs");

const { requireWindowsSecurity, secureRegistry } = require("./backend/windows-security.cjs");

const scope = "plugin-knowledge";

function createStockStore(profile, botId, { shared = false } = {}) {
  if (
    botId !== undefined &&
    (typeof botId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(botId))
  ) {
    throw new Error("Use the exact bot ID from Orca, not its display name");
  }
  requireWindowsSecurity();
  // Orca may supply a case-variant profile path on Windows; match the MCP entry
  // point by canonicalizing an existing owner-supplied profile, not a tool input.
  profile = existsSync(profile) ? realpathSync(profile) : resolve(profile);
  const bindingId = shared ? scope : (botId ?? scope);
  const service = new KnowledgeWorkerService();
  const pluginDirectory = join(profile, "plugin-knowledge");
  const registryDirectory =
    botId && !shared ? join(pluginDirectory, "bots", botId) : pluginDirectory;
  let lane = Promise.resolve();
  let nextId = 0;
  let agentVault;

  function run(apply, { signal, mutation = false, provision = false } = {}) {
    const task = lane.then(async () => {
      signal?.throwIfAborted();
      secureRegistry(registryDirectory, provision);
      const revocation = new SharedArrayBuffer(4);
      const revoke = () => Atomics.store(new Int32Array(revocation), 0, 1);
      signal?.addEventListener("abort", revoke, { once: true });
      const invoke = (request, expectedBinding, write = false, localImport = false) =>
        service.handle(
          {
            ...request,
            id: nextId++,
            registryDirectory,
            ...(shared && write ? { writerBotId: botId } : {}),
            authority: {
              audience: write
                ? { kind: "owner-private", botId: bindingId, sessionId: "local-mcp" }
                : { kind: "operator", botId: bindingId },
              writesEnabled: write,
              expectedBinding,
              revocation,
            },
          },
          localImport,
        );
      try {
        const result = await (mutation
          ? withFileTransactionLock(join(pluginDirectory, "stock-operation"), () => apply(invoke))
          : apply(invoke));
        secureRegistry(registryDirectory);
        return result;
      } catch (error) {
        if (mutation && error?.code === "ELOCKED") {
          throw new Error(
            "Knowledge storage is busy. Wait for any save or import to finish, then retry.",
            { cause: error },
          );
        }
        throw error;
      } finally {
        signal?.removeEventListener("abort", revoke);
      }
    });
    lane = task.catch(() => undefined);
    return task;
  }

  function forAgent(apply, options) {
    return run(async (invoke) => {
      const binding = await invoke({ operation: "binding" });
      if (binding?.state !== "ready") {
        throw new Error("Connect a Knowledge folder in Orca before using its tools");
      }
      if (agentVault && agentVault !== binding.vaultId) {
        throw new Error(
          "The Knowledge folder changed. Reconnect this MCP server to use the new folder.",
        );
      }
      agentVault = binding.vaultId;
      const expectedBinding = { vaultId: binding.vaultId, revision: binding.revision };
      return apply((request, write) => invoke(request, expectedBinding, write), binding);
    }, options);
  }

  function publish(operation, input, signal) {
    return forAgent(
      async (invoke, binding) => {
        if (!binding.writesEnabled) {
          throw new Error(
            "Knowledge writes are disabled. Enable agent saves in the Knowledge tab to write.",
          );
        }
        if (operation === "remember") {
          return invoke({ operation, input }, true);
        }
        const { ontologyFingerprint } = await invoke({
          operation: "query",
          input: { operation: "status" },
        });
        if (!ontologyFingerprint) {
          throw new Error("Knowledge ontology is unavailable; nothing was saved");
        }
        return invoke(
          {
            operation,
            input: {
              ...input,
              expectedVaultId: binding.vaultId,
              expectedOntologyFingerprint: ontologyFingerprint,
            },
          },
          true,
        );
      },
      { signal, mutation: true },
    );
  }

  return {
    call(request, signal) {
      return run((invoke) => invoke(request), {
        signal,
        mutation: request.operation === "configure",
        provision: request.operation === "configure",
      });
    },
    importPages(binding, ontologyFingerprint, input, signal) {
      const expectedBinding = { vaultId: binding.vaultId, revision: binding.revision };
      return run(
        (invoke) => invoke({
          operation: "mutate",
          input: {
            ...input,
            operation: "publish_batch",
            expectedVaultId: binding.vaultId,
            expectedOntologyFingerprint: ontologyFingerprint,
          },
        }, expectedBinding, false, true),
        { signal, mutation: true },
      );
    },
    query(input, signal) {
      return forAgent((invoke) => invoke({ operation: "query", input }), { signal });
    },
    status(signal) {
      return forAgent(
        async (invoke, binding) => {
          const { available, counts, ontologyFingerprint, coverage } = await invoke({
            operation: "query",
            input: { operation: "status" },
          });
          return {
            available,
            counts,
            ontologyFingerprint,
            coverage,
            writesEnabled: binding.writesEnabled,
          };
        },
        { signal },
      );
    },
    browseFiles(vaultId, operation, input, signal) {
      return forAgent(async (invoke, binding) => {
        if (!binding.browseOnly || binding.vaultId !== vaultId) {
          throw new Error("The authorized read-only vault is not connected to this bot");
        }
        await assertBrowseVault(binding.folder, vaultId);
        let result;
        if (operation === "status") {
          result = { available: true, mode: "files", writesEnabled: false };
        } else if (operation === "list") {
          const { entries } = await listFolderRecords(binding.folder, input.directory, input.query, signal);
          const end = input.offset + 20;
          result = {
            entries: entries.slice(input.offset, end),
            nextOffset: end < entries.length ? end : null,
          };
        } else if (operation === "search") {
          result = await searchFolderText(binding.folder, input.query, signal);
        } else if (operation === "read") {
          const text = await readFolderDocument(binding.folder, input.path, true);
          const end = input.offset + 3000;
          result = {
            path: input.path,
            text: text.slice(input.offset, end),
            nextOffset: end < text.length ? end : null,
          };
        } else {
          throw new Error("Unknown read-only file operation");
        }
        const current = await invoke({ operation: "binding" });
        if (current?.vaultId !== vaultId || current.revision !== binding.revision) {
          throw new Error("Knowledge folder changed during this operation");
        }
        await assertBrowseVault(binding.folder, vaultId);
        signal.throwIfAborted();
        return result;
      }, { signal });
    },
    history(input, signal) {
      return forAgent(
        (invoke) => invoke({ operation: "recover", input: { ...input, operation: "history" } }),
        { signal },
      );
    },
    savePage(input, signal) {
      return publish("savePage", input, signal);
    },
    remember(input, signal) {
      return publish("remember", input, signal);
    },
    editBody(input, signal) {
      return publish("mutate", { ...input, operation: "edit_body" }, signal);
    },
    async close() {
      await lane;
      service.close();
    },
  };
}

module.exports = { createStockStore, scope };
