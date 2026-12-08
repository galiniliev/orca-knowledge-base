import stock from "./stock-store.cjs";
import engine from "./backend/dist/engine.cjs";

const stores = new Map();

export default function activate(orca) {
  const profile = process.env.ORCA_USER_DATA_PATH;
  if (!profile) {
    throw new Error("Orca did not provide a profile path for Knowledge");
  }
  const handle = (name, run) => {
    orca.panels.handle(name, (input, { signal }) => {
      const { botId, ...data } = input ?? {};
      if (!stores.has(botId)) {
        stores.set(botId, stock.createStockStore(profile, botId));
      }
      return run(stores.get(botId), data, botId, signal);
    });
  };
  const call = (name, makeRequest) =>
    handle(name, (store, data, botId, signal) => store.call(makeRequest(data, botId), signal));
  call("knowledge.binding", () => ({ operation: "binding" }));
  call("knowledge.configure", (input, botId) => ({
    operation: "configure",
    input: { ...input, botId: botId ?? stock.scope, writesEnabled: input.writesEnabled === true },
  }));
  call("knowledge.browse", (input) => ({
    operation: "query",
    input: { ...input, operation: input.query ? "grep" : "records" },
  }));
  call("knowledge.preview", ({ id, expectedHash, offset }) => ({
    operation: "query",
    input: { operation: "record", id, expectedHash, offset, maxChars: 3000 },
  }));
  const files = (name, run) =>
    handle(name, async (store, input, _botId, signal) => {
      const currentFolder = async () => {
        const binding = await store.call({ operation: "binding" }, signal);
        if (
          binding?.state !== "ready" ||
          binding.vaultId !== input.vaultId ||
          binding.revision !== input.revision
        ) {
          throw new Error("Knowledge folder changed; refresh and try again");
        }
        await engine.assertBrowseVault(binding.folder, binding.vaultId);
        return binding;
      };
      const binding = await currentFolder();
      const result = await run(binding.folder, input, signal, binding.browseOnly === true);
      await currentFolder();
      signal.throwIfAborted();
      return result;
    });
  files("knowledge.files", engine.listFolderDocuments);
  files("knowledge.filePreview", (folder, input, _signal, browseOnly) =>
    engine.previewFolderDocument(folder, input.id, browseOnly),
  );
}

export async function deactivate() {
  await Promise.all([...stores.values()].map((store) => store.close()));
  stores.clear();
}
