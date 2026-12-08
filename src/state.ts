import { atom, plugin, read, set } from "orca";
import { fitsSidebarTree, folderKey, folderTree, type FolderEntry } from "./file-tree";

export type Binding = {
  vaultId: string;
  folder: string;
  state: string;
  revision: number;
  writesEnabled: boolean;
  browseOnly?: true;
};
type LocalBot = { id: string; name: string };
type FolderListing = {
  directory: string;
  parent: string | null;
  folders: { path: string; name: string }[];
  more: boolean;
};
type Scope = { botId?: string };
type BindingStamp = Pick<Binding, "vaultId" | "revision">;
type WorkspaceLink = { id: string; name: string };
type BrowseInput = Scope & { query?: string; limit: number; offset: number; snapshot?: string };

declare module "orca" {
  interface PluginRequests {
    "knowledge.bots": { input: null; output: LocalBot[] };
    "knowledge.folders": { input: { path: string }; output: FolderListing };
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
    "knowledge.workspace": { input: Scope & BindingStamp; output: WorkspaceLink | null };
    "knowledge.openWorkspace": {
      input: Scope & BindingStamp & { workspaceId: string };
      output: { opened: true };
    };
    "knowledge.files": {
      input: Scope & BindingStamp & { directory: string };
      output: FolderEntry[];
    };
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
export const workspaceLink = atom<WorkspaceLink | null>(null);
export type SelectedBot = { id: string; host: "local" } | { host: "remote" } | null;
const savedScope = atom("knowledge-bot", "", { persist: "workspace" });
export const selectedBot = atom<SelectedBot | undefined>(undefined);
export const botScope = atom("");
let manualScope = false;

export function setSelectedBot(bot: SelectedBot): void {
  const previous = read(selectedBot);
  if (
    previous === bot ||
    (previous &&
      bot &&
      previous.host === bot.host &&
      (previous.host === "remote" || (bot.host === "local" && previous.id === bot.id)))
  )
    return;
  set(selectedBot, bot);
  manualScope = false;
  void refresh();
}
export const localBots = atom<LocalBot[]>([]);
export const botListError = atom(false);
export const folderPicker = atom<FolderListing | null>(null);
export const pickingFolder = atom(false);
let pickerRequest = 0;

export async function loadBots(): Promise<void> {
  try {
    const bots = await plugin.request("knowledge.bots", null);
    set(localBots, bots);
    set(botListError, false);
  } catch {
    set(botListError, true);
  }
}

export function closeFolderPicker(): void {
  ++pickerRequest;
  set(folderPicker, null);
  set(pickingFolder, false);
}

export async function browseFolder(path: string): Promise<void> {
  const request = ++pickerRequest;
  set(pickingFolder, true);
  set(error, null);
  try {
    const listing = await plugin.request("knowledge.folders", { path });
    if (request === pickerRequest) set(folderPicker, listing);
  } catch (reason) {
    if (request === pickerRequest) fail(reason);
  } finally {
    if (request === pickerRequest) set(pickingFolder, false);
  }
}

function scope(): Scope {
  const botId = read(botScope);
  return botId ? { botId } : {};
}

export function applyBotScope(value: string): void {
  if (read(busy) || (value && !read(localBots).some((bot) => bot.id === value))) return;
  manualScope = true;
  if (read(selectedBot) === undefined) set(savedScope, value);
  set(botScope, value);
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
  closeFolderPicker();
  if (value === "configure") {
    void loadBots();
  } else {
    void refresh();
  }
}
export const error = atom<string | null>(null);
export const notice = atom<string | null>(null);
export const incomplete = atom(false);
export const busy = atom(false);
export const files = atom<FileRow[]>([]);
export const directories = atom<ReadonlyMap<string, FolderEntry[]>>(new Map());
const pendingDirectories = new Map<string, symbol>();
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

export function remoteContextUnavailable(): boolean {
  return read(selectedBot)?.host === "remote" && !manualScope;
}

export async function refresh(): Promise<void> {
  const current = ++sequence;
  ++requestSequence;
  const bot = read(selectedBot);
  if (!manualScope || bot === undefined) {
    set(botScope, bot === undefined ? read(savedScope) : bot?.host === "local" ? bot.id : "");
  }
  set(binding, null);
  set(workspaceLink, null);
  closeFolderPicker();
  set(files, []);
  set(directories, new Map());
  pendingDirectories.clear();
  set(selectedFile, "");
  set(preview, null);
  ++previewSequence;
  set(error, null);
  set(notice, null);
  set(incomplete, false);
  listedQuery = "";
  set(busy, !remoteContextUnavailable());
  if (remoteContextUnavailable()) {
    set(folder, "");
    set(writesEnabled, false);
    return;
  }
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
    if (result?.state === "ready") {
      if (read(section) === "browse") {
        void loadWorkspaceLink(result, current);
        await loadDirectory("");
      } else if (read(section) === "records") {
        await browse(false, current);
      }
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
  if (read(busy) || remoteContextUnavailable() || !read(folder).trim()) {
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

async function loadWorkspaceLink(selected: Binding, generation: number): Promise<void> {
  try {
    const workspace = await plugin.request("knowledge.workspace", {
      ...scope(),
      vaultId: selected.vaultId,
      revision: selected.revision,
    });
    if (generation === sequence) set(workspaceLink, workspace);
  } catch {
    // Browsing does not depend on Orca’s workspace catalog.
  }
}

export async function openWorkspace(): Promise<void> {
  const selected = read(binding);
  const workspace = read(workspaceLink);
  if (!selected || !workspace) return;
  const generation = sequence;
  set(error, null);
  try {
    await plugin.request("knowledge.openWorkspace", {
      ...scope(),
      vaultId: selected.vaultId,
      revision: selected.revision,
      workspaceId: workspace.id,
    });
  } catch (reason) {
    if (generation === sequence) fail(reason);
  }
}

async function loadDirectory(directory: string): Promise<void> {
  const selected = read(binding);
  if (selected?.state !== "ready" || pendingDirectories.has(directory)) {
    return;
  }
  const generation = sequence;
  const token = Symbol();
  pendingDirectories.set(directory, token);
  set(error, null);
  try {
    const entries = await plugin.request("knowledge.files", {
      ...scope(),
      vaultId: selected.vaultId,
      revision: selected.revision,
      directory,
    });
    const expanded = read(expandedFolders);
    if (generation === sequence && (!directory || expanded.includes(folderKey(directory)))) {
      const next = new Map(read(directories)).set(directory, entries);
      if (!fitsSidebarTree(folderTree(next, expanded))) {
        throw new Error(
          directory
            ? "This folder is too large to show with the current branches. Collapse other folders and try again."
            : "This folder is too large for Orca’s sidebar tree.",
        );
      }
      set(directories, next);
    }
  } catch (reason) {
    if (generation === sequence) {
      set(
        expandedFolders,
        read(expandedFolders).filter((key) => key !== folderKey(directory)),
      );
      fail(reason);
    }
  } finally {
    if (pendingDirectories.get(directory) === token) {
      pendingDirectories.delete(directory);
    }
  }
}

export async function browse(append = false, current = sequence): Promise<void> {
  const selected = read(binding);
  if (selected?.state !== "ready" || selected.browseOnly || read(section) !== "records") {
    return;
  }
  const request = ++requestSequence;
  set(busy, true);
  set(error, null);
  try {
    const term = read(query).trim();
    let replace = !append || term !== listedQuery;
    let updated = false;
    const load = (offset: number, observedSnapshot?: string) => {
      const data = {
        ...scope(),
        ...(term ? { query: term } : {}),
        limit: 50,
        offset,
        ...(observedSnapshot ? { snapshot: observedSnapshot } : {}),
      };
      return plugin.request("knowledge.browse", data);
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
  const records = read(section) === "records";
  const item = records
    ? read(files).find((file) => file.id === key)
    : [...read(directories).values()].some((entries) =>
          entries.some((entry) => !entry.folder && entry.path === key),
        )
      ? { id: key, hash: "", title: key.split("/").at(-1) ?? key, path: key }
      : null;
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
      records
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

export function toggleDirectory(key: string, expanded: boolean): void {
  if (!key.startsWith("folder:/")) {
    return;
  }
  if (!expanded) {
    set(
      expandedFolders,
      read(expandedFolders).filter((item) => item !== key && !item.startsWith(`${key}/`)),
    );
    return;
  }
  const directory = key.slice("folder:/".length);
  const all = read(directories);
  const open = [...new Set([...read(expandedFolders), key])];
  if (all.has(directory) && !fitsSidebarTree(folderTree(all, open))) {
    set(error, "Orca’s sidebar tree is full. Collapse another folder and try again.");
    return;
  }
  set(error, null);
  set(expandedFolders, open);
  if (!all.has(directory)) {
    void loadDirectory(directory);
  }
}
