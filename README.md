# Knowledge Base for Orca

Attach an Orca bot to a Git-backed folder on its execution host. Use the **Knowledge** tab to configure the folder, browse or search records, and open a read-only preview in Orca’s main editor. Authorized bot sessions can search the same knowledge base, inspect evidence, and save durable notes when writes are enabled.

## Compatibility

**Development preview.** This plugin requires an Orca build with both the `knowledge.*` host methods and the authenticated `orca.knowledge.handle` worker API. The manifest’s minimum version describes the schema it uses; a stock build with that version number alone is not sufficient. The host integration is tracked in [Orca PR #59736](https://github.com/stablyai/orca/pull/59736).

With a compatible host, run `orca plugin dev watch /path/to/orca-knowledge-base` and review the normal trusted-worker consent prompt. The plugin runs its backend in a separate Node process. The checked-in JavaScript bundle requires no checkout or `node_modules` at runtime. There is no separate Knowledge access-management screen.

Keep the configured knowledge folder and the host’s Knowledge state directory together when backing up. Git history alone does not preserve the journal or request receipts. Uninstalling the plugin should not delete either location.

## Build and validate

Run from this repository. Use a compatible Orca integration checkout with its dependencies installed:

```sh
node backend/build.mjs /path/to/orca-checkout
(cd /path/to/orca-checkout && pnpm validate:plugin /path/to/orca-knowledge-base)
```

The backend implementation and its readable source live here. The build still consumes host-side shared contracts and filesystem/SQLite helpers from that Orca checkout. Commit `backend/dist/engine.cjs` and its third-party notices alongside any changes that affect the bundle. Orca installs the tagged tree; it does not run this build for you.

## Community directory

Follow [Add your plugin](https://orca.dev/plugins/add) after testing on a released compatible Orca build. The public repository must have the root format-2 manifest and license, the `orca-plugin` GitHub topic, and a pushed `vX.Y.Z` tag matching the manifest version. Check the directory’s [status page](https://orca.dev/plugins/galiniliev/orca-knowledge-base) after tagging. Until the required host API ships, do not add the topic or push a listing tag.

MIT. See `LICENSE`, `backend/NOTICE.md`, and `backend/dist/THIRD_PARTY_LICENSES.txt` for attribution.
