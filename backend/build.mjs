import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve, join, dirname, relative } from "node:path";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";

await import("./build-runtime.mjs");

const args = process.argv.slice(2);
if (args.length !== 1) {
  throw new Error("Usage: node backend/build.mjs /path/to/compatible/orca-checkout");
}
const orca = realpathSync(resolve(args[0]));
const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(join(orca, "package.json"));
const { build } = require("esbuild");
const { createWorkspaceSourceResolver } = await import(
  pathToFileURL(join(orca, "config/scripts/workspace/source-exports/workspace-source-exports.mjs"))
    .href
);

const options = {
  absWorkingDir: root,
  tsconfigRaw: {},
  alias: createWorkspaceSourceResolver(orca).esbuildAliases,
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  legalComments: "linked",
  write: false,
  metafile: true,
  nodePaths: [join(orca, "node_modules")],
  plugins: [
    {
      name: "orca-build-inputs",
      setup(build) {
        const runtimePrefix = build.initialOptions.outfile === "mcp.cjs" ? "./backend/" : "../";
        build.onResolve({ filter: /windows-security-addon(?:\.ts)?$/ }, () => ({ path: `${runtimePrefix}windows-security.cjs`, external: true }));
        build.onResolve({ filter: /(?:^|\/)knowledge-files(?:\.ts)?$/ }, () => ({ path: `${runtimePrefix}runtime/knowledge-files.mjs`, external: true }));
        build.onResolve({ filter: /^orca-build:src\// }, ({ path }) =>
          build.resolve(path.slice("orca-build:".length).replace(/^/, "./"), {
            resolveDir: orca,
            kind: "import-statement",
          }),
        );
      },
    },
  ],
};
const results = await Promise.all([
  build({
    ...options,
    entryPoints: ["backend/src/knowledge-worker-service.ts"],
    outfile: "backend/dist/engine.cjs",
  }),
  build({
    ...options,
    entryPoints: ["backend/src/stock-mcp.ts"],
    outfile: "mcp.cjs",
    external: ["./stock-store.cjs"],
  }),
]);

const packages = new Map();
const inputs = new Set(results.flatMap((result) => Object.keys(result.metafile.inputs)));
for (const input of inputs) {
  let directory = dirname(resolve(root, input));
  while (directory !== dirname(directory)) {
    const manifest = join(directory, "package.json");
    if (existsSync(manifest)) {
      const { name, version, private: internal } = JSON.parse(readFileSync(manifest, "utf8"));
      if (name && version && !internal && directory.includes("node_modules")) {
        packages.set(`${name}@${version}`, directory);
      }
      break;
    }
    directory = dirname(directory);
  }
}

const notices = [];
for (const [name, directory] of [...packages].sort(([a], [b]) => a.localeCompare(b, "en"))) {
  const file = ["LICENSE", "LICENSE.md", "LICENSE.txt", "LICENCE", "COPYING"].find((candidate) =>
    existsSync(join(directory, candidate)),
  );
  if (!file) {
    throw new Error(`Missing license file for bundled dependency ${name}`);
  }
  notices.push(`# ${name}\n\n${readFileSync(join(directory, file), "utf8").trim()}`);
}
mkdirSync(join(root, "backend/dist"), { recursive: true });
writeFileSync(
  join(root, "backend/dist/THIRD_PARTY_LICENSES.txt"),
  `${notices.join("\n\n---\n\n")}\n`,
);

for (const file of results.flatMap((result) => result.outputFiles)) {
  let text = file.text;
  for (const input of inputs) {
    if (!input.startsWith("../")) continue;
    const absolute = resolve(root, input);
    const dependency = input.split("/node_modules/").at(-1);
    const label = input.includes("/node_modules/")
      ? `dependency/${dependency}`
      : `orca/${relative(orca, absolute).replaceAll("\\", "/")}`;
    text = text.replaceAll(input, label);
  }
  writeFileSync(file.path, text);
}
