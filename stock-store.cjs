const { join } = require("node:path");
const { KnowledgeWorkerService } = require("./backend/dist/engine.cjs");

const scope = "plugin-knowledge";

function createStockStore(profile) {
  const service = new KnowledgeWorkerService();
  const registryDirectory = join(profile, "plugin-knowledge");
  let lane = Promise.resolve();
  let nextId = 0;

  function call(request, signal) {
    const task = lane.then(async () => {
      signal?.throwIfAborted();
      const revocation = new SharedArrayBuffer(4);
      const revoke = () => Atomics.store(new Int32Array(revocation), 0, 1);
      signal?.addEventListener("abort", revoke, { once: true });
      try {
        return await service.handle({
          ...request,
          id: nextId++,
          registryDirectory,
          authority: {
            audience: { kind: "operator", botId: scope },
            writesEnabled: false,
            revocation,
          },
        });
      } finally {
        signal?.removeEventListener("abort", revoke);
      }
    });
    lane = task.catch(() => undefined);
    return task;
  }

  return {
    call,
    async close() {
      await lane;
      service.close();
    },
  };
}

module.exports = { createStockStore, scope };
