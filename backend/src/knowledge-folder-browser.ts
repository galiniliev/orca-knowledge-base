import { createHash } from "node:crypto";
import { lstat, opendir } from "node:fs/promises";
import { dirname } from "node:path";
import { checkedKnowledgePath, readKnowledgeFile } from "./knowledge-files";

const maxEntries = 10000;
const maxDepth = 8;
const maxResults = 200;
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

function isDocument(path: unknown, browseOnly: boolean): path is string {
  if (typeof path !== "string" || path.length > 512 || !textFile.test(path)) {
    return false;
  }
  const parts = path.split("/");
  return (
    parts.length <= maxDepth + 1 && parts.every(visibleName) && !hiddenPartition(path, browseOnly)
  );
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
  input: { query?: string; offset: number; snapshot?: string },
  signal: AbortSignal,
  browseOnly = false,
) {
  if (!Number.isSafeInteger(input.offset) || input.offset < 0) {
    throw new Error("Invalid Knowledge file offset");
  }
  const paths: string[] = [];
  const term = input.query?.trim().toLowerCase();
  let visited = 0;
  let complete = true;
  const walk = async (prefix: string, depth: number): Promise<void> => {
    const directory = dirname(await checkedKnowledgePath(root, `${prefix}_`));
    const before = await lstat(directory, { bigint: true });
    for await (const entry of await opendir(directory)) {
      signal.throwIfAborted();
      if (++visited > maxEntries) {
        complete = false;
        break;
      }
      const path = prefix + entry.name;
      if (!visibleName(entry.name) || hiddenPartition(path, browseOnly)) {
        continue;
      }
      if (entry.isDirectory() && depth < maxDepth) {
        await walk(`${path}/`, depth + 1);
        if (visited > maxEntries) {
          break;
        }
      } else if (entry.isDirectory()) {
        complete = false;
      } else if (
        entry.isFile() &&
        isDocument(path, browseOnly) &&
        (!term || path.toLowerCase().includes(term))
      ) {
        paths.push(path);
      }
    }
    const after = await lstat(dirname(await checkedKnowledgePath(root, `${prefix}_`)), {
      bigint: true,
    });
    if (before.dev !== after.dev || before.ino !== after.ino) {
      throw new Error("Knowledge directory changed during browse; refresh and try again");
    }
  };
  await walk("", 0);
  paths.sort();
  // Each result can add nine tree items; stay below the stock panel's 2,000-item limit.
  if (paths.length > maxResults) {
    paths.length = maxResults;
    complete = false;
  }
  const hash = createHash("sha256").update(JSON.stringify(paths)).digest("hex");
  if (input.snapshot && input.snapshot !== hash) {
    throw new Error("Knowledge catalog snapshot changed; restart paging");
  }
  const page = paths.slice(input.offset, input.offset + 50);
  const end = input.offset + page.length;
  return {
    records: page.map((path) => ({ id: path, hash: "", path, title: "" })),
    nextOffset: end < paths.length ? end : null,
    snapshot: hash,
    total: paths.length,
    coverage: { complete },
  };
}

export async function previewFolderDocument(root: string, path: unknown, browseOnly = false) {
  if (!isDocument(path, browseOnly)) {
    throw new Error("Only visible Markdown and text files can be previewed");
  }
  const bytes = await readKnowledgeFile(root, path, maxPreviewBytes);
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (text.includes("\0")) {
    throw new Error("The file is not plain text");
  }
  const cutoff = /[\uD800-\uDBFF]/.test(text[15999] ?? "") ? 15999 : 16000;
  const body = text.slice(0, cutoff);
  return { record: { body }, nextOffset: null, truncated: body.length < text.length };
}
