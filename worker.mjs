import stock from "./stock-store.cjs";

let store;

export default function activate(orca) {
  const profile = process.env.ORCA_USER_DATA_PATH;
  if (!profile) {
    throw new Error("Orca did not provide a profile path for Knowledge");
  }
  store = stock.createStockStore(profile);
  const handle = (name, makeRequest) => {
    orca.panels.handle(name, (input, { signal }) => store.call(makeRequest(input), signal));
  };
  handle("knowledge.binding", () => ({ operation: "binding" }));
  handle("knowledge.configure", (input) => ({
    operation: "configure",
    input: { ...input, botId: stock.scope, writesEnabled: input.writesEnabled === true },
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
  await store?.close();
}
