# Knowledge Base for Orca

Browse and search a Git-backed Knowledge folder in stock Orca. The **Knowledge** tab configures the local folder, lists records by title, and previews them read-only in the tab. No Orca rebuild or host patch is needed.

## Try it locally

1. Use Orca 1.4.292 or newer. With Orca already running, load this checkout:

   ```sh
   orca plugin dev watch /absolute/path/to/orca-knowledge-base
   ```

2. Review Orca's normal trusted-worker consent prompt and open **Knowledge** in the right sidebar of a workspace.
3. Under **Configure**, enter an absolute path on this computer. For testing, use a dedicated local Git repository. The plugin can create the folder if needed; it does not pull, push, reset, or delete the previous folder.

One folder is connected per Orca profile. The panel browses Knowledge records, not arbitrary Markdown files. An existing Knowledge vault whose registry is missing or from the native integration preview is not imported automatically. Keep the folder and the `plugin-knowledge` directory under your Orca profile together when backing up.

## Connect local agents through MCP

In Orca **Settings → MCP servers**, add a local stdio server:

- **Command:** the absolute path to Node.js (22.13 or newer).
- **Arguments:** `/absolute/path/to/orca-knowledge-base/mcp.cjs`, then the absolute path to the Orca profile directory that configured the KB. Use the profile directory, **not** the Git folder.

Enable it only for agents and workspaces you want to share this folder with. The configured client can call `knowledge_search`, `knowledge_read`, and `knowledge_evidence`; it cannot pick a different folder in a tool call. Access is read-only until you enable **Allow connected agents to save pages** in the Knowledge tab. A useful project instruction is: “Before planning a change, search Knowledge for prior decisions or worked examples. Verify important results against the current repository.”

To try the write path, enable saves, then ask an enabled agent to use `knowledge_save_page` to create a test page. New pages default to the `project` type. Edits require the ID, revision, and hash from a prior read. A successful response reports the publication and whether its local Git checkpoint committed. Reuse the same request ID only when retrying the same save. If you select a different folder, restart the MCP client before giving it access to the new folder.

Stock Orca does not provide this plugin with verified bot or conversation identity. Enabling saves grants write access to any MCP client you connected to this profile; it is not a per-bot permission. MCP is opt-in, not automatic across bot turns, automations, or workers. The stock panel does not use the native left file tree or center editor, and there is no bulk Markdown import.

## Build and validate

The checked-in bundles run without an Orca source checkout or `node_modules`. To rebuild them from source, use a historical Orca integration checkout containing the Knowledge contracts and its installed dependencies:

```sh
node backend/build.mjs /path/to/orca-integration-checkout
orca plugin check .
node test/mcp-publication.mjs /path/to/orca-integration-checkout
```

The build still consumes contracts and filesystem/SQLite helpers from that historical source. This is a development dependency, not a requirement for installing or using the plugin. Commit `backend/dist/engine.cjs`, `mcp.cjs`, and the accompanying notices alongside changes that affect the bundles.

## Community directory

See [Add your plugin](https://orca.dev/plugins/add). The public repository needs its root manifest and license, the `orca-plugin` GitHub topic, and a pushed `vX.Y.Z` tag matching the manifest. Pushing a commit alone does not list the plugin.

MIT. See `LICENSE`, `backend/NOTICE.md`, and `backend/dist/THIRD_PARTY_LICENSES.txt` for attribution.
