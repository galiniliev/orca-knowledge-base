import { atom, plugin, read, set } from "orca";

type Binding = {
  vaultId: string;
  folder: string;
  state: string;
  revision: number;
  writesEnabled: boolean;
  browseOnly?: true;
};
type Scope = { botId?: string };
type BindingStamp = Pick<Binding, "vaultId" | "revision">;
type BrowseInput = Scope & { query?: string; limit: number; offset: number; snapshot?: string };

declare module "orca" {
  interface PluginRequests {
    "knowledge.binding": { input: Scope | null; output: Binding | null };
    "knowledge.configure": {
      input: Scope & {
        folder: string;
        expectedRevision: number | null;
        create: boolean;
        writesEnabled: boolean;
        requestId: string;
      };
      output: Binding;
    };
    "knowledge.files": { input: BrowseInput & BindingStamp; output: unknown };
    "knowledge.filePreview": { input: Scope & BindingStamp & { id: string }; output: unknown };
    "knowledge.browse": { input: BrowseInput; output: unknown };
    "knowledge.preview": {
      input: Scope & { id: string; expectedHash: string; offset: number };
      output: unknown;
    };
  }
}

export type FileRow = {
  id: string;
  hash: string;
  path: string;
  title: string;
};
export const binding = atom<Binding | null>(null);
export const folder = atom("");
export const botScope = atom("knowledge-bot", "", { persist: "workspace" });
export const botDraft = atom("");

function scope(): Scope {
  const botId = read(botScope);
  return botId ? { botId } : {};
}

export function applyBotScope(): void {
  const bot = read(botDraft).trim().toLowerCase();
  if (bot && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(bot)) {
    set(
      error,
      "Enter the exact bot ID from Orca, or leave the field blank for the profile folder.",
    );
    return;
  }
  set(botScope, bot);
  void refresh();
}
export const create = atom(false);
export const writesEnabled = atom(false);
export const query = atom("");
export const section = atom("section", "browse", { persist: "workspace" });
export function changeSection(value: string): void {
  if (value === read(section)) {
    return;
  }
  set(section, value);
  if (value !== "configure") {
    void refresh();
  }
}
export const error = atom<string | null>(null);
export const notice = atom<string | null>(null);
export const incomplete = atom(false);
export const busy = atom(false);
export const files = atom<FileRow[]>([]);
export const selectedFile = atom("");
export const preview = atom<{
  title: string;
  body: string;
  nextOffset: number | null;
  truncated: boolean;
} | null>(null);
let previewSequence = 0;
export const expandedFolders = atom<string[]>([]);
export const nextOffset = atom<number | null>(null);
export const snapshot = atom<string | null>(null);
export const total = atom(0);
let listedQuery = "";
let sequence = 0;
let requestSequence = 0;
let pendingConfiguration: { key: string; requestId: string } | null = null;

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function object(value: unknown): Record<string, unknown> {
  if (!isObject(value)) {
    throw new Error("Knowledge returned an invalid response");
  }
  return value;
}

function text(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("Knowledge returned an invalid text field");
  }
  return value;
}

function number(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new Error("Knowledge returned an invalid numeric field");
  }
  return value;
}

function fail(reason: unknown): void {
  set(error, reason instanceof Error ? reason.message : String(reason));
}

export async function refresh(): Promise<void> {
  const current = ++sequence;
  ++requestSequence;
  set(binding, null);
  set(botDraft, read(botScope));
  set(files, []);
  set(selectedFile, "");
  set(preview, null);
  ++previewSequence;
  set(error, null);
  set(notice, null);
  set(incomplete, false);
  listedQuery = "";
  set(busy, true);
  try {
    const result = await plugin.request("knowledge.binding", read(botScope) ? scope() : null);
    if (current !== sequence) {
      return;
    }
    set(binding, result);
    set(folder, result?.folder ?? "");
    set(create, false);
    set(writesEnabled, result?.writesEnabled ?? false);
    set(query, "");
    set(expandedFolders, []);
    set(snapshot, null);
    set(nextOffset, null);
    set(total, 0);
    if (result?.state === "ready" && read(section) !== "configure") {
      await browse(false, current);
    }
  } catch (reason) {
    if (current === sequence) {
      fail(reason);
    }
  } finally {
    if (current === sequence) {
      set(busy, false);
    }
  }
}

export async function connect(): Promise<void> {
  const current = read(binding);
  if (!read(folder).trim()) {
    return;
  }
  const generation = sequence;
  const input = {
    ...scope(),
    folder: read(folder).trim(),
    expectedRevision: current?.revision ?? null,
    create: read(create),
    writesEnabled: read(writesEnabled),
  };
  const key = JSON.stringify(input);
  if (pendingConfiguration?.key !== key) {
    pendingConfiguration = { key, requestId: crypto.randomUUID() };
  }
  const pending = pendingConfiguration;
  set(busy, true);
  set(error, null);
  try {
    await plugin.request("knowledge.configure", {
      ...input,
      requestId: pending.requestId,
    });
    if (pendingConfiguration === pending) {
      pendingConfiguration = null;
    }
    if (generation === sequence) {
      set(section, "browse");
      await refresh();
    }
  } catch (reason) {
    if (generation === sequence) {
      fail(reason);
    }
  } finally {
    if (generation === sequence) {
      set(busy, false);
    }
  }
}

export async function browse(append = false, current = sequence): Promise<void> {
  const selected = read(binding);
  if (selected?.state !== "ready" || (selected.browseOnly && read(section) === "records")) {
    return;
  }
  const request = ++requestSequence;
  set(busy, true);
  set(error, null);
  try {
    const term = read(query).trim();
    let replace = !append || term !== listedQuery;
    let updated = false;
    const records = read(section) === "records";
    const load = (offset: number, observedSnapshot?: string) => {
      const data = {
        ...scope(),
        ...(term ? { query: term } : {}),
        limit: 50,
        offset,
        ...(observedSnapshot ? { snapshot: observedSnapshot } : {}),
      };
      return records
        ? plugin.request("knowledge.browse", data)
        : plugin.request("knowledge.files", {
            ...data,
            vaultId: selected.vaultId,
            revision: selected.revision,
          });
    };
    let response: unknown;
    try {
      response = await load(
        replace ? 0 : (read(nextOffset) ?? 0),
        replace ? undefined : (read(snapshot) ?? undefined),
      );
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      if (replace || !message.includes("Knowledge catalog snapshot changed; restart paging")) {
        throw reason;
      }
      if (current !== sequence || request !== requestSequence) {
        return;
      }
      replace = true;
      updated = true;
      response = await load(0);
    }
    const result = object(response);
    if (current !== sequence || request !== requestSequence) {
      return;
    }
    if (!Array.isArray(result.records)) {
      throw new Error("Knowledge returned an invalid file list");
    }
    const rows = result.records.map((value) => {
      const item = object(value);
      return {
        id: text(item.id),
        hash: text(item.hash),
        path: text(item.path),
        title: text(item.title),
      };
    });
    const roots = (items: FileRow[]) =>
      items.flatMap((item) =>
        item.path.includes("/") ? [`folder:/${item.path.split("/")[0]}`] : [],
      );
    const previousRoots = new Set(roots(read(files)));
    set(files, replace ? rows : [...read(files), ...rows]);
    listedQuery = term;
    set(notice, updated ? "Knowledge changed. The file list has been refreshed." : null);
    set(expandedFolders, [
      ...new Set([
        ...read(expandedFolders),
        ...roots(rows).filter((key) => !previousRoots.has(key)),
      ]),
    ]);
    set(nextOffset, result.nextOffset === null ? null : number(result.nextOffset));
    set(snapshot, text(result.snapshot));
    set(total, number(result.total));
    if (replace) {
      set(selectedFile, "");
      set(preview, null);
      ++previewSequence;
    }
    set(incomplete, object(result.coverage).complete !== true);
  } catch (reason) {
    if (current === sequence && request === requestSequence) {
      fail(reason);
    }
  } finally {
    if (current === sequence && request === requestSequence) {
      set(busy, false);
    }
  }
}

export async function selectFile(key: string, append = false): Promise<void> {
  const item = read(files).find((file) => file.id === key);
  const selected = read(binding);
  if (!item || !selected) {
    return;
  }
  const offset = append ? read(preview)?.nextOffset : 0;
  if (offset == null) {
    return;
  }
  const request = ++previewSequence;
  set(selectedFile, key);
  if (!append) {
    set(preview, null);
  }
  set(error, null);
  try {
    const result = object(
      read(section) === "records"
        ? await plugin.request("knowledge.preview", {
            ...scope(),
            id: item.id,
            expectedHash: item.hash,
            offset,
          })
        : await plugin.request("knowledge.filePreview", {
            ...scope(),
            id: item.id,
            vaultId: selected.vaultId,
            revision: selected.revision,
          }),
    );
    if (request !== previewSequence) {
      return;
    }
    set(preview, {
      title: item.title || item.path,
      body: (append ? (read(preview)?.body ?? "") : "") + text(object(result.record).body),
      nextOffset: result.nextOffset === null ? null : number(result.nextOffset),
      truncated: result.truncated === true,
    });
  } catch (reason) {
    if (request === previewSequence) {
      fail(reason);
    }
  }
}

export function toggleFolder(key: string, expanded: boolean): void {
  const next = new Set(read(expandedFolders));
  if (expanded) {
    next.add(key);
  } else {
    next.delete(key);
  }
  set(expandedFolders, [...next]);
}
