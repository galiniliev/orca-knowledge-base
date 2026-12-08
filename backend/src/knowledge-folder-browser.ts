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

export function recordFolder<T extends { path: string }>(directory: string, records: Iterable<T>) {
  const prefix = directory ? `${directory}/` : "";
  const folders = new Set<string>();
  const files: (T & { folder: false })[] = [];
  for (const record of records) {
    if (!record.path.startsWith(prefix)) continue;
    const name = record.path.slice(prefix.length);
    const slash = name.indexOf("/");
    if (slash >= 0) folders.add(prefix + name.slice(0, slash));
    else if (name) files.push({ ...record, folder: false });
  }
  return [
    ...[...folders].sort((a, b) => a.localeCompare(b)).map((path) => ({ path, folder: true as const })),
    ...files.sort((a, b) => a.path.localeCompare(b.path)),
  ];
}

export async function listFolderRecords(
  root: string,
  directory: string,
  query: string,
  signal: AbortSignal,
) {
  const normalize = (value: string) => value.normalize("NFKC").toLowerCase();
  const term = normalize(query);
  const titleOf = (path: string) => basename(path).replace(textFile, "").replace(/[-_]+/g, " ").trim();
  const matches = (path: string) => normalize(titleOf(path)).includes(term) || normalize(path).includes(term);
  const hasMatch = async (dir: string): Promise<boolean> => {
    for (const entry of await listFolderDocuments(root, { directory: dir }, signal, true)) {
      if (entry.folder ? await hasMatch(entry.path) : matches(entry.path)) return true;
    }
    return false;
  };
  const entries = [];
  for (const entry of await listFolderDocuments(root, { directory }, signal, true)) {
    if (entry.folder) {
      if (!term || await hasMatch(entry.path)) entries.push(entry);
    } else if (matches(entry.path)) {
      entries.push({ ...entry, title: titleOf(entry.path) });
    }
  }
  return { entries, complete: true };
}

export async function readFolderDocument(root: string, path: unknown, browseOnly = false) {
  if (!isVisiblePath(path, browseOnly) || !textFile.test(path)) {
    throw new Error("Only visible Markdown and text files can be previewed");
  }
  const bytes = await readKnowledgeFile(root, path, maxPreviewBytes);
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (text.includes("\0")) {
    throw new Error("The file is not plain text");
  }
  return text;
}

export async function assertFolderDocument(root: string, path: unknown, browseOnly = false) {
  await readFolderDocument(root, path, browseOnly);
}

export async function searchFolderText(root: string, query: string, signal: AbortSignal) {
  const terms = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [])];
  if (!terms.length || terms.length > 64) throw new Error("Search requires 1–64 keywords");
  const hits: { path: string; snippet: string; score: number }[] = [];
  let skipped = 0;
  async function scan(directory: string) {
    for (const entry of await listFolderDocuments(root, { directory }, signal, true)) {
      if (entry.folder) {
        await scan(entry.path);
        continue;
      }
      let text: string;
      try {
        text = await readFolderDocument(root, entry.path, true);
      } catch {
        skipped++;
        continue;
      }
      const pathWords = new Set(entry.path.toLowerCase().match(/[\p{L}\p{N}_]+/gu));
      const matches = new Set<string>();
      let snippet = "";
      let best = 0;
      for (const line of text.split("\n")) {
        const words = new Set(line.toLowerCase().match(/[\p{L}\p{N}_]+/gu));
        const matched = terms.filter((term) => words.has(term));
        for (const term of matched) matches.add(term);
        if (matched.length > best) {
          best = matched.length;
          const start = Math.max(0, line.toLowerCase().indexOf(matched[0]!) - 80);
          snippet = line.slice(start, start + 320).trim();
        }
      }
      const titleMatches = terms.filter((term) => pathWords.has(term));
      const count = new Set([...matches, ...titleMatches]).size;
      if (count === terms.length) {
        hits.push({ path: entry.path, snippet, score: best + titleMatches.length * 2 });
      }
    }
  }
  await scan("");
  return {
    records: hits.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
      .slice(0, 10).map(({ path, snippet }) => ({ path, snippet })),
    total: hits.length,
    coverage: { complete: skipped === 0, skipped },
  };
}
