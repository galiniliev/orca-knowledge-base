const { join } = require("node:path");
const { KnowledgeWorkerService, withFileTransactionLock } = require("./backend/dist/engine.cjs");

const scope = "plugin-knowledge";

function createStockStore(profile) {
  const service = new KnowledgeWorkerService();
  const registryDirectory = join(profile, "plugin-knowledge");
  let lane = Promise.resolve();
  let nextId = 0;
  let agentVault;

  function run(apply, { signal, mutation = false } = {}) {
    const task = lane.then(async () => {
      signal?.throwIfAborted();
      const revocation = new SharedArrayBuffer(4);
      const revoke = () => Atomics.store(new Int32Array(revocation), 0, 1);
      signal?.addEventListener("abort", revoke, { once: true });
      const invoke = (request, expectedBinding, write = false) =>
        service.handle({
          ...request,
          id: nextId++,
          registryDirectory,
          authority: {
            audience: write
              ? { kind: "owner-private", botId: scope, sessionId: "local-mcp" }
              : { kind: "operator", botId: scope },
            writesEnabled: write,
            expectedBinding,
            revocation,
          },
        });
      try {
        return await (mutation
          ? withFileTransactionLock(join(registryDirectory, "stock-operation"), () => apply(invoke))
          : apply(invoke));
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

  return {
    call(request, signal) {
      return run((invoke) => invoke(request), {
        signal,
        mutation: request.operation === "configure",
      });
    },
    query(input, signal) {
      return forAgent((invoke) => invoke({ operation: "query", input }), { signal });
    },
    savePage(input, signal) {
      return forAgent(
        async (invoke, binding) => {
          if (!binding.writesEnabled) {
            throw new Error(
              "Knowledge writes are disabled. Enable agent saves in the Knowledge tab to write.",
            );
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
              operation: "savePage",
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
    },
    async close() {
      await lane;
      service.close();
    },
  };
}

module.exports = { createStockStore, scope };
