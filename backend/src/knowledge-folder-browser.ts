import { createHash } from "node:crypto";
import { lstat, opendir } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { checkedKnowledgePath, readKnowledgeFile } from "./knowledge-files";

// Stock Orca’s Tree supports 16 levels.
const maxDepth = 16;
const maxPreviewBytes = 256 * 1024;
function hiddenPartition(path: string, browseOnly: boolean): boolean {
  const [root, child] = path.toLowerCase().split("/", 2);
  return (
    root === "conversations" ||
    root === "vault.json" ||
    (root === "private" && (!browseOnly || child === "artifacts"))
  );
}
const textFile = /\.(?:md|markdown|txt)$/i;

function visibleName(name: string): boolean {
  return Boolean(name) && !name.startsWith(".") && !/[. ]$|[\\:\x00-\x1f\x7f]/.test(name);
}

function isVisiblePath(path: unknown, browseOnly: boolean): path is string {
  if (typeof path !== "string" || path.length > 512) {
    return false;
  }
  const parts = path.split("/");
  return parts.length <= maxDepth && parts.every(visibleName) && !hiddenPartition(path, browseOnly);
}

export async function assertBrowseVault(root: string, vaultId: string): Promise<void> {
  const manifest = JSON.parse(
    (await readKnowledgeFile(root, "vault.json", 64 * 1024)).toString("utf8"),
  );
  if (manifest?.vaultId !== vaultId) {
    throw new Error("Knowledge folder identity has changed; refresh and try again");
  }
}

export async function listFolderDocuments(
  root: string,
  input: { directory: string },
  signal: AbortSignal,
  browseOnly = false,
) {
  const { directory } = input;
  if (directory !== "" && !isVisiblePath(directory, browseOnly)) {
    throw new Error("Only visible Knowledge folders can be browsed");
  }
  const prefix = directory ? `${directory}/` : "";
  const checkedDirectory = async () => dirname(await checkedKnowledgePath(root, `${prefix}_`));
  const path = await checkedDirectory();
  const before = await lstat(path, { bigint: true });
  const entries: { path: string; folder: boolean }[] = [];
  for await (const entry of await opendir(path)) {
    signal.throwIfAborted();
    const relative = prefix + entry.name;
    if (!isVisiblePath(relative, browseOnly)) {
      continue;
    }
    if (entry.isDirectory() || (entry.isFile() && textFile.test(relative))) {
      entries.push({ path: relative, folder: entry.isDirectory() });
    }
  }
  const after = await lstat(await checkedDirectory(), { bigint: true });
  if (before.dev !== after.dev || before.ino !== after.ino) {
    throw new Error("Knowledge directory changed during browse; refresh and try again");
  }
  return entries.sort(
    (a, b) => Number(b.folder) - Number(a.folder) || a.path.localeCompare(b.path),
  );
}

export async function listFolderRecords(
  root: string,
  input: { query?: string; offset: number; snapshot?: string },
  signal: AbortSignal,
) {
  const folders = [""];
  const records: { id: string; path: string; title: string }[] = [];
  const normalize = (value: string) => value.normalize("NFKC").toLowerCase();
  const query = normalize(input.query ?? "").trim();
  for (let directory = folders.pop(); directory !== undefined; directory = folders.pop()) {
    const entries = await listFolderDocuments(root, { directory }, signal, true);
    for (const { path, folder } of entries) {
      if (folder) {
        folders.push(path);
      } else {
        const title = basename(path).replace(textFile, "").replace(/[-_]+/g, " ").trim();
        if (normalize(title).includes(query) || normalize(path).includes(query)) {
          records.push({ id: path, path, title });
        }
      }
    }
  }
  const snapshot = createHash("sha256").update(JSON.stringify(records)).digest("hex");
  if (input.snapshot && input.snapshot !== snapshot) {
    throw new Error("Knowledge catalog snapshot changed; restart paging");
  }
  const end = input.offset + 50;
  return {
    records: records.slice(input.offset, end),
    total: records.length,
    snapshot,
    nextOffset: end < records.length ? end : null,
    coverage: { complete: true },
  };
}

export async function assertFolderDocument(root: string, path: unknown, browseOnly = false) {
  if (!isVisiblePath(path, browseOnly) || !textFile.test(path)) {
    throw new Error("Only visible Markdown and text files can be previewed");
  }
  const bytes = await readKnowledgeFile(root, path, maxPreviewBytes);
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (text.includes("\0")) {
    throw new Error("The file is not plain text");
  }
}
