import { isAbsolute, join, relative, sep } from "node:path";
import { listLocalBots } from "./pickers.mjs";
import stock from "./stock-store.cjs";
import engine from "./backend/dist/engine.cjs";

const stores = new Map();

async function containingWorkspace(orca, folder) {
  const { workspaces } = await orca.host.call("workspace.list");
  const candidates = workspaces.flatMap((workspace) => {
    if (
      (workspace.hostId !== "local" && workspace.hostId !== null) ||
      !isAbsolute(workspace.path)
    ) {
      return [];
    }
    const path = relative(workspace.path, folder);
    if (isAbsolute(path) || path === ".." || path.startsWith(`..${sep}`)) {
      return [];
    }
    return [{ workspace, depth: path ? path.split(sep).length : 0 }];
  });
  candidates.sort((a, b) => a.depth - b.depth);
  const [best, second] = candidates;
  return best && best.depth !== second?.depth ? best.workspace : null;
}

export default function activate(orca) {
  const profile = process.env.ORCA_USER_DATA_PATH;
  if (!profile) {
    throw new Error("Orca did not provide a profile path for Knowledge");
  }
  orca.panels.handle("knowledge.bots", (_input, { signal }) => listLocalBots(signal));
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
  const currentFolder = async (store, input, signal) => {
    const binding = await store.call({ operation: "binding" }, signal);
    if (
      binding?.state !== "ready" ||
      binding.vaultId !== input.vaultId ||
      binding.revision !== input.revision
    ) {
      throw new Error("Knowledge folder changed; refresh and try again");
    }
    await engine.assertBrowseVault(binding.folder, binding.vaultId);
    signal.throwIfAborted();
    return binding;
  };
  handle("knowledge.browse", async (store, input, _botId, signal) => {
    const binding = await currentFolder(store, input, signal);
    const { query, offset, limit, snapshot } = input;
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      (query !== undefined && typeof query !== "string")
    ) {
      throw new Error("Invalid Knowledge search or page offset");
    }
    const result = binding.browseOnly
      ? await engine.listFolderRecords(binding.folder, { query, offset, snapshot }, signal)
      : await store.call(
          {
            operation: "query",
            input: { operation: query ? "grep" : "records", query, offset, limit, snapshot },
          },
          signal,
        );
    await currentFolder(store, input, signal);
    return result;
  });
  const files = (name, run) =>
    handle(name, async (store, input, _botId, signal) => {
      const binding = await currentFolder(store, input, signal);
      const result = await run(binding.folder, input, signal, binding.browseOnly === true);
      await currentFolder(store, input, signal);
      return result;
    });
  files("knowledge.workspace", async (folder) => {
    const workspace = await containingWorkspace(orca, folder);
    return workspace ? { id: workspace.id, name: workspace.name } : null;
  });
  handle("knowledge.openWorkspace", async (store, input, _botId, signal) => {
    const binding = await currentFolder(store, input, signal);
    const workspace = await containingWorkspace(orca, binding.folder);
    if (!workspace || workspace.id !== input.workspaceId) {
      throw new Error("The workspace changed. Refresh Knowledge and try again.");
    }
    await currentFolder(store, input, signal);
    return orca.host.call("workspace.open", { workspaceId: workspace.id });
  });
  files("knowledge.files", engine.listFolderDocuments);
  handle("knowledge.openFile", async (store, input, _botId, signal) => {
    const binding = await currentFolder(store, input, signal);
    const workspace = await containingWorkspace(orca, binding.folder);
    let document = input.path;
    if (input.record !== undefined) {
      const { id, expectedHash } = input.record ?? {};
      if (
        typeof id !== "string" ||
        typeof expectedHash !== "string" ||
        !/^[0-9a-f]{16,64}$/.test(expectedHash)
      ) {
        throw new Error("Open a Knowledge record using its observed ID and hash");
      }
      const location = await store.call(
        { operation: "recordLocation", input: { id, expectedHash } },
        signal,
      );
      document = join("private", location.path);
    } else {
      await engine.assertFolderDocument(binding.folder, document, binding.browseOnly);
    }
    await currentFolder(store, input, signal);
    if (!workspace) return { opened: false, reason: "no-workspace" };
    const path = relative(workspace.path, join(binding.folder, document)).split(sep).join("/");
    try {
      return await orca.host.call("editor.open", {
        workspaceId: workspace.id,
        path,
        preview: "markdown",
      });
    } catch (error) {
      if (error?.code !== "invalid_params" && error?.code !== "unavailable") throw error;
      return { opened: false, reason: "unsupported" };
    }
  });
}

export async function deactivate() {
  await Promise.all([...stores.values()].map((store) => store.close()));
  stores.clear();
}
