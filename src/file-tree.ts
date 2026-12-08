import type { TreeItem } from "orca";
import type { FileRow } from "./state";

export function knowledgeFileTree(files: FileRow[]): TreeItem[] {
  const root: TreeItem[] = [];
  const folders = new Map<string, { key: string; label: string; children: TreeItem[] }>();
  for (const file of files) {
    const parts = file.path.split("/");
    const name = parts.pop() ?? file.path;
    const label = file.title.trim().replace(/\s+/g, " ") || name;
    let children = root;
    let path = "";
    for (const part of parts) {
      path += `/${part}`;
      let folder = folders.get(path);
      if (!folder) {
        folder = { key: `folder:${path}`, label: part, children: [] };
        folders.set(path, folder);
        children.push(folder);
      }
      children = folder.children;
    }
    children.push({ key: file.id, label });
  }
  const sort = (items: readonly TreeItem[]): TreeItem[] =>
    [...items]
      .sort(
        (a, b) =>
          Number(Boolean(b.children)) - Number(Boolean(a.children)) ||
          a.label.localeCompare(b.label),
      )
      .map((item) => (item.children ? { ...item, children: sort(item.children) } : item));
  return sort(root);
}

export type FolderEntry = { path: string; folder: boolean };
export const folderKey = (path: string) => `folder:/${path}`;

export function folderTree(
  directories: ReadonlyMap<string, FolderEntry[]>,
  expanded: readonly string[],
  directory = "",
): TreeItem[] {
  return (directories.get(directory) ?? []).map(({ path, folder }) => {
    const label = path.split("/").at(-1) ?? path;
    if (!folder) {
      return { key: path, label, icon: "file-text" };
    }
    const key = folderKey(path);
    const loaded = directories.get(path);
    return {
      key,
      label,
      icon: "folder",
      hasChildren: !loaded || loaded.length > 0,
      ...(loaded && expanded.includes(key)
        ? { children: folderTree(directories, expanded, path) }
        : {}),
    };
  });
}

export function fitsSidebarTree(items: readonly TreeItem[]): boolean {
  const count = (rows: readonly TreeItem[]): number =>
    rows.reduce((sum, row) => sum + 1 + (row.children ? count(row.children) : 0), 0);
  // Leave room for the other controls in Orca’s 512 KiB render budget.
  return (
    count(items) <= 2000 && new TextEncoder().encode(JSON.stringify(items)).byteLength <= 450_000
  );
}
