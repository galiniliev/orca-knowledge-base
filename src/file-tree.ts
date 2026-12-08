import type { TreeItem } from "orca";
export type FolderEntry = { path: string; folder: boolean; title?: string; id?: string; hash?: string };
export const folderKey = (path: string) => `folder:/${path}`;

export function folderTree(
  directories: ReadonlyMap<string, FolderEntry[]>,
  expanded: readonly string[],
  directory = "",
): TreeItem[] {
  return (directories.get(directory) ?? []).map(({ path, folder, title, id }) => {
    const label = path.split("/").at(-1) ?? path;
    if (!folder) {
      return { key: id ?? path, label: title?.trim().replace(/\s+/g, " ") || label, icon: "file-text" };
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
