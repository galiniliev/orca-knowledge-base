import stock from "./stock-store.cjs";

const stores = new Map();

export default function activate(orca) {
  const profile = process.env.ORCA_USER_DATA_PATH;
  if (!profile) {
    throw new Error("Orca did not provide a profile path for Knowledge");
  }
  const handle = (name, makeRequest) => {
    orca.panels.handle(name, (input, { signal }) => {
      const { botId, ...data } = input ?? {};
      if (!stores.has(botId)) {
        stores.set(botId, stock.createStockStore(profile, botId));
      }
      return stores.get(botId).call(makeRequest(data, botId), signal);
    });
  };
  handle("knowledge.binding", () => ({ operation: "binding" }));
  handle("knowledge.configure", (input, botId) => ({
    operation: "configure",
    input: { ...input, botId: botId ?? stock.scope, writesEnabled: input.writesEnabled === true },
  }));
  handle("knowledge.browse", (input) => ({
    operation: "query",
    input: { ...input, operation: input.query ? "grep" : "records" },
  }));
  handle("knowledge.preview", ({ id, expectedHash, offset }) => ({
    operation: "query",
    input: { operation: "record", id, expectedHash, offset, maxChars: 3000 },
  }));
}

export async function deactivate() {
  await Promise.all([...stores.values()].map((store) => store.close()));
  stores.clear();
}
