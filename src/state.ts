import { atom, host, plugin, read, set } from "orca";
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
type Scope = { botId?: string };
type BindingStamp = Pick<Binding, "vaultId" | "revision">;
type WorkspaceLink = { id: string; name: string };

declare module "orca" {
  interface PluginRequests {
    "knowledge.bots": { input: null; output: LocalBot[] };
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
    "knowledge.recordFolder": {
      input: Scope & BindingStamp & { directory: string; query: string };
      output: { entries: FolderEntry[]; complete: boolean };
    };
    "knowledge.openFile": {
      input: Scope &
        BindingStamp & ({ path: string } | { record: { id: string; expectedHash: string } });
      output: { opened: true } | { opened: false; reason: "no-workspace" | "unsupported" };
    };
  }
}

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

function resetFolderPicker(): void {
  ++pickerRequest;
  set(pickingFolder, false);
}

const pickDirectory = host.call as typeof host.call &
  ((method: "files.pickDirectory") => Promise<{ path: string | null }>);

export async function pickFolder(): Promise<void> {
  if (read(busy) || read(pickingFolder)) return;
  const request = ++pickerRequest;
  set(pickingFolder, true);
  set(error, null);
  try {
    const { path } = await pickDirectory("files.pickDirectory");
    if (request === pickerRequest && path) set(folder, path);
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
  set(fileOpenNotice, null);
  ++fileOpenSequence;
  resetFolderPicker();
  if (value === "configure") {
    void loadBots();
  } else {
    void refresh();
  }
}
export const error = atom<string | null>(null);
export const incomplete = atom(false);
export const busy = atom(false);
export const directories = atom<ReadonlyMap<string, FolderEntry[]>>(new Map());
const pendingDirectories = new Map<string, symbol>();
export const selectedFile = atom("");
export const fileOpenNotice = atom<string | null>(null);
let fileOpenSequence = 0;
export const expandedFolders = atom<string[]>([]);
let listedQuery = "";
let sequence = 0;
let pendingConfiguration: { key: string; requestId: string } | null = null;

function fail(reason: unknown): void {
  set(error, reason instanceof Error ? reason.message : String(reason));
}

export function remoteContextUnavailable(): boolean {
  return read(selectedBot)?.host === "remote" && !manualScope;
}

export async function refresh(): Promise<void> {
  const current = ++sequence;
  const bot = read(selectedBot);
  if (!manualScope || bot === undefined) {
    set(botScope, bot === undefined ? read(savedScope) : bot?.host === "local" ? bot.id : "");
  }
  set(binding, null);
  set(workspaceLink, null);
  resetFolderPicker();
  set(directories, new Map());
  pendingDirectories.clear();
  set(selectedFile, "");
  set(fileOpenNotice, null);
  ++fileOpenSequence;
  set(error, null);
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
    if (result?.state === "ready") {
      if (read(section) === "browse") {
        void loadWorkspaceLink(result, current);
        await loadDirectory("");
      } else if (read(section) === "records") {
        await loadDirectory("");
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
    const data = { ...scope(), vaultId: selected.vaultId, revision: selected.revision, directory };
    const view = read(section);
    const result =
      view === "records"
        ? await plugin.request("knowledge.recordFolder", { ...data, query: listedQuery })
        : { entries: await plugin.request("knowledge.files", data), complete: true };
    const expanded = read(expandedFolders);
    if (
      generation === sequence &&
      pendingDirectories.get(directory) === token &&
      view === read(section) &&
      (!directory || expanded.includes(folderKey(directory)))
    ) {
      const { entries } = result;
      if (!result.complete) set(incomplete, true);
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
    if (generation === sequence && pendingDirectories.get(directory) === token) {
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

export async function searchRecords(): Promise<void> {
  if (read(busy) || read(section) !== "records") return;
  const generation = sequence;
  listedQuery = read(query).trim();
  pendingDirectories.clear();
  set(directories, new Map());
  set(expandedFolders, []);
  set(selectedFile, "");
  set(fileOpenNotice, null);
  set(incomplete, false);
  ++fileOpenSequence;
  set(busy, true);
  try {
    await loadDirectory("");
  } finally {
    if (generation === sequence) set(busy, false);
  }
}

export async function selectFile(key: string): Promise<void> {
  const selected = read(binding);
  if (!selected) return;
  const item = [...read(directories).values()]
    .flat()
    .find((entry) => !entry.folder && (entry.id ?? entry.path) === key);
  if (!item) return;
  const target =
    item.id && item.hash
      ? { record: { id: item.id, expectedHash: item.hash } }
      : { path: item.path };
  const request = ++fileOpenSequence;
  set(selectedFile, key);
  set(fileOpenNotice, null);
  set(error, null);
  try {
    const result = await plugin.request("knowledge.openFile", {
      ...scope(),
      ...target,
      vaultId: selected.vaultId,
      revision: selected.revision,
    });
    if (request === fileOpenSequence && !result.opened) {
      set(
        fileOpenNotice,
        result.reason === "no-workspace"
          ? "Add the folder as an Orca workspace to open its files here."
          : "This Orca build can list Knowledge files but can’t open them in the main pane.",
      );
    }
  } catch (reason) {
    if (request === fileOpenSequence) {
      fail(reason);
    }
  }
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
