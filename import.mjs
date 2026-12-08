import { realpath } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";
import { parseArgs } from "node:util";
import stock from "./stock-store.cjs";
import engine from "./backend/dist/engine.cjs";

const usage =
  "Usage: node import.mjs --profile PROFILE --from SOURCE --into DESTINATION [--bot BOT_UUID]";

function contains(parent, child) {
  const path = relative(parent, child);
  return !isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`);
}

async function* documents(root, signal, directory = "") {
  for (const entry of await engine.listFolderDocuments(root, { directory }, signal, true)) {
    if (entry.folder) yield* documents(root, signal, entry.path);
    else yield entry.path;
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      help: { type: "boolean" },
      profile: { type: "string" },
      from: { type: "string" },
      into: { type: "string" },
      bot: { type: "string" },
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  if (![values.profile, values.from, values.into].every((value) => value && isAbsolute(value))) {
    throw new Error(usage);
  }
  const [profile, source, destination] = await Promise.all(
    [values.profile, values.from, values.into].map((path) => realpath(path)),
  );
  if (contains(source, destination) || contains(destination, source)) {
    throw new Error("Source and destination must be separate, non-overlapping folders");
  }
  const store = stock.createStockStore(profile, values.bot);
  const signal = new AbortController().signal;
  const counts = { filesPublished: 0, pages: 0, skipped: 0, issues: 0 };
  try {
    const binding = await store.call({ operation: "binding" }, signal);
    if (binding?.state !== "ready" || binding.browseOnly || binding.folder !== destination) {
      throw new Error("Connect the destination as a managed Knowledge folder in Orca first");
    }
    const { ontologyFingerprint } = await store.status(signal);
    if (!ontologyFingerprint) throw new Error("Destination Knowledge ontology is unavailable");
    for await (const path of documents(source, signal)) {
      try {
        const input = await engine.readKnowledgeImport(source, path);
        if (input.skipped) {
          counts.skipped++;
          console.log(`Skipped ${path}: ${input.skipped}`);
          continue;
        }
        const receipt = await store.importPages(binding, ontologyFingerprint, input, signal);
        if (receipt.state !== "published") throw new Error(receipt.message ?? receipt.state);
        counts.filesPublished++;
        counts.pages += receipt.items.length;
        console.log(
          `Available: ${path} (${receipt.items.length} page(s), Git ${receipt.git.state})`,
        );
        if (receipt.git.state !== "committed") counts.issues++;
      } catch (error) {
        counts.issues++;
        console.error(`${path}: ${error.message}`);
        // A changed destination invalidates the rest of this import.
        const current = await store.call({ operation: "binding" }, signal);
        if (current?.revision !== binding.revision || current?.vaultId !== binding.vaultId)
          throw error;
      }
    }
  } finally {
    await store.close();
    console.log(JSON.stringify(counts));
    if (counts.issues) process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
