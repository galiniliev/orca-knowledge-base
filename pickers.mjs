import { execFile } from "node:child_process";
import { readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export async function listLocalBots(signal) {
  const cli =
    process.platform === "linux" ? "orca-ide" : process.platform === "win32" ? "orca.exe" : "orca";
  const { stdout } = await run(cli, ["bot", "list", "--environment", "local", "--json"], {
    signal,
    timeout: 5000,
    windowsHide: true,
  });
  const result = JSON.parse(stdout);
  if (!result.ok || !Array.isArray(result.result?.bots))
    throw new Error("Could not list Orca bots");
  const bots = result.result.bots
    .filter(
      ({ id, name, server }) =>
        !server &&
        /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) &&
        typeof name === "string" &&
        name.trim(),
    )
    .map(({ id, name }) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (bots.length > 498) throw new Error("Too many bots for the picker");
  return bots;
}

export async function browseFolders(path) {
  const directory = await realpath(isAbsolute(path ?? "") ? path : homedir());
  const entries = await readdir(directory, { withFileTypes: true });
  const folders = entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => ({ path: join(directory, entry.name), name: entry.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const parent = dirname(directory);
  return {
    directory,
    parent: parent === directory ? null : parent,
    folders: folders.slice(0, 500),
    more: folders.length > 500,
  };
}
