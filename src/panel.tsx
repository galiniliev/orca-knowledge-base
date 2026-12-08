import { folderTree, knowledgeFileTree } from "./file-tree";
import {
  Button,
  Callout,
  CodeView,
  EmptyState,
  Heading,
  IconButton,
  Input,
  Markdown,
  type PanelContext,
  read,
  Select,
  Row,
  set,
  Stack,
  Switch,
  Tab,
  Tabs,
  Text,
  Tree,
} from "orca";
import {
  applyBotScope,
  type Binding,
  botListError,
  browseFolder,
  closeFolderPicker,
  folderPicker,
  loadBots,
  localBots,
  pickingFolder,
  botScope,
  browse,
  busy,
  connect,
  changeSection,
  binding,
  create,
  directories,
  error,
  files,
  folder,
  nextOffset,
  notice,
  openWorkspace,
  incomplete,
  query,
  selectedFile,
  expandedFolders,
  selectFile,
  toggleDirectory,
  toggleFolder,
  refresh,
  remoteContextUnavailable,
  setSelectedBot,
  type SelectedBot,
  preview,
  section,
  total,
  workspaceLink,
  writesEnabled,
} from "./state";

export function setup(
  ctx: PanelContext & {
    readonly selectedBot?: SelectedBot;
    onSelectedBotChange?(listener: (bot: SelectedBot) => void): { dispose(): void };
  },
): void {
  if (ctx.onSelectedBotChange) ctx.subscriptions.push(ctx.onSelectedBotChange(setSelectedBot));
  void loadBots();
  if (ctx.selectedBot !== undefined) setSelectedBot(ctx.selectedBot);
  else void refresh();
}

function Configure() {
  const selected = read(binding);
  const remote = remoteContextUnavailable();
  return (
    <Stack gap="md">
      <Select
        label="Knowledge for"
        value={remote ? "remote" : read(botScope) || "shared"}
        options={[
          ...(remote
            ? [{ value: "remote", label: "Selected bot (another host)", disabled: true }]
            : []),
          { value: "shared", label: "Shared Knowledge" },
          ...read(localBots).map((bot) => ({ value: bot.id, label: bot.name })),
          ...(read(botScope) && !read(localBots).some((bot) => bot.id === read(botScope))
            ? [{ value: read(botScope), label: "Previously selected bot" }]
            : []),
        ]}
        onChange={(value) => applyBotScope(value === "shared" ? "" : value)}
        disabled={read(busy)}
      />
      {read(botListError) ? (
        <Text muted size="xs">
          Orca’s local bot list is unavailable. Check that the Orca CLI is on PATH and reopen
          Configure.
        </Text>
      ) : null}
      {remote ? (
        <Text>Choose a local bot or Shared Knowledge to configure a folder on this computer.</Text>
      ) : (
        <FolderSettings selected={selected} />
      )}
    </Stack>
  );
}

function FolderSettings({ selected }: { selected: Binding | null }) {
  return (
    <>
      <Heading level={3}>
        {read(botScope) ? "Bot Knowledge folder" : "Shared Knowledge folder"}
      </Heading>
      <Text>
        Choose an absolute folder on the computer running this plugin. Knowledge files stay there;
        the plugin installation is separate.
      </Text>
      <Input
        label="Folder path"
        value={read(folder)}
        onChange={(value) => set(folder, value)}
        placeholder="Absolute path to your knowledge folder"
        disabled={read(busy)}
      />
      <FolderPicker />
      <Switch
        label="Create the folder if it does not exist"
        checked={read(create)}
        onChange={(value) => set(create, value)}
        disabled={read(busy)}
      />
      <Switch
        label="Allow connected agents to save pages"
        checked={read(writesEnabled)}
        onChange={(value) => set(writesEnabled, value)}
        disabled={read(busy) || Boolean(selected?.browseOnly && read(folder) === selected.folder)}
      />
      <Button
        onPress={() => void connect()}
        disabled={
          read(busy) || read(pickingFolder) || Boolean(read(folderPicker)) || !read(folder).trim()
        }
      >
        {selected ? "Save configuration" : "Connect folder"}
      </Button>
      <Callout title="Your files stay yours" icon="branch">
        <Text>
          Knowledge saves retain local Git history. Only enable saves for agents you trust. No
          automatic pull, push, reset, or deletion. Changing this connection leaves the previous
          folder intact.
        </Text>
      </Callout>
    </>
  );
}

function FolderPicker() {
  const current = read(folderPicker);
  const loading = read(pickingFolder);
  if (!current) {
    return (
      <Button
        variant="outline"
        icon="folder"
        disabled={read(busy) || loading}
        onPress={() => void browseFolder(read(folder).trim())}
      >
        {loading ? "Opening folders…" : "Choose folder…"}
      </Button>
    );
  }
  return (
    <Stack gap="sm">
      <Text muted size="xs">
        {current.directory}
      </Text>
      {current.parent ? (
        <Button
          variant="ghost"
          disabled={loading}
          onPress={() => void browseFolder(current.parent!)}
        >
          Go to parent folder
        </Button>
      ) : null}
      {current.folders.length ? (
        <Select
          label="Open a subfolder"
          placeholder="Select a folder"
          options={current.folders.map(({ name }, index) => ({
            value: String(index),
            label: name,
          }))}
          disabled={loading}
          onChange={(index) => {
            const child = current.folders[Number(index)];
            if (child) void browseFolder(child.path);
          }}
        />
      ) : null}
      {current.more ? (
        <Text muted size="xs">
          Showing the first 500 subfolders. You can paste another path above.
        </Text>
      ) : null}
      <Row gap="xs">
        <Button
          variant="outline"
          disabled={loading}
          onPress={() => {
            set(folder, current.directory);
            closeFolderPicker();
          }}
        >
          Use this folder
        </Button>
        <Button variant="ghost" onPress={closeFolderPicker}>
          Cancel
        </Button>
      </Row>
    </Stack>
  );
}

function Browse({ records = false }: { records?: boolean }) {
  const searchLabel = "Search records";
  if (remoteContextUnavailable()) {
    return (
      <EmptyState
        icon="book"
        title="This bot’s Knowledge is on another host"
        description="Open Knowledge on the bot’s host or choose a local scope under Configure."
      />
    );
  }
  const selected = read(binding);
  if (!selected && read(busy)) {
    return <Text muted>Loading Knowledge…</Text>;
  }
  if (!selected) {
    return (
      <Stack gap="md">
        <EmptyState
          icon="book"
          title="No knowledge folder connected"
          description="Connect a folder to browse its Markdown and text files."
        />
        <Button onPress={() => changeSection("configure")}>Connect knowledge folder</Button>
      </Stack>
    );
  }
  if (selected.state !== "ready") {
    return (
      <EmptyState
        icon="warning"
        title="Knowledge needs attention"
        description="The configured storage is not ready. Check its folder and configuration; missing data will not be recreated empty."
      />
    );
  }
  if (records && selected.browseOnly) {
    return (
      <EmptyState
        icon="book"
        title="This vault is connected for browsing only"
        description="Use Browse to read its Markdown files. Validated records and agent tools require the original registry and journal."
      />
    );
  }
  const workspace = records ? null : read(workspaceLink);
  const activateFile = ({ key }: { key: string }) => {
    if (key.startsWith("folder:/")) {
      toggleDirectory(key, true);
    } else {
      void selectFile(key);
    }
  };
  return (
    <Stack gap="md">
      <Text muted size="xs">
        {selected.folder}
      </Text>
      {workspace ? (
        <Button variant="ghost" icon="folder" onPress={() => void openWorkspace()}>
          Open workspace: {workspace.name}
        </Button>
      ) : null}
      {selected.browseOnly ? (
        <Text muted size="xs">
          Existing vault · agent tools off
        </Text>
      ) : null}
      {!records ? (
        <>
          {read(directories).get("")?.length ? (
            <Tree
              label="Knowledge files"
              items={folderTree(read(directories), read(expandedFolders))}
              selected={read(selectedFile)}
              expanded={read(expandedFolders)}
              onToggle={({ key, expanded }) => toggleDirectory(key, expanded)}
              onSelect={activateFile}
              onAction={activateFile}
            />
          ) : read(busy) ? (
            <Text muted>Loading files…</Text>
          ) : read(directories).has("") ? (
            <EmptyState
              icon="book"
              title="No files or folders"
              description="Browse shows visible folders and Markdown or text files."
            />
          ) : null}
        </>
      ) : (
        <>
          <Row gap="xs">
            <Input
              label={searchLabel}
              labelHidden
              placeholder={searchLabel}
              value={read(query)}
              onChange={(value) => set(query, value)}
              onSubmit={() => void browse()}
            />
            <IconButton
              icon="search"
              label={searchLabel}
              onPress={() => void browse()}
              disabled={read(busy)}
            />
          </Row>
          {read(notice) ? (
            <Text muted size="xs">
              {read(notice)}
            </Text>
          ) : null}
          {read(incomplete) ? (
            <Callout tone="warning" title="Some records need attention" icon="warning">
              <Text>
                Some files are invalid or withheld. Review the folder’s validation issues before
                relying on a search miss.
              </Text>
            </Callout>
          ) : null}
          <Text muted size="xs">
            {read(files).length} of {read(total)} records · read-only
          </Text>
          {read(files).length ? (
            <Tree
              label="Knowledge records"
              items={knowledgeFileTree(read(files))}
              selected={read(selectedFile)}
              expanded={read(expandedFolders)}
              onToggle={({ key, expanded }) => toggleFolder(key, expanded)}
              onSelect={({ key }) => void selectFile(key)}
              onAction={({ key }) => void selectFile(key)}
            />
          ) : read(busy) ? (
            <Text muted>Loading records…</Text>
          ) : (
            <EmptyState
              icon="book"
              title={read(query).trim() ? "No matching records" : "No saved records yet"}
              description="Pages saved through Knowledge appear here."
            />
          )}
          {read(nextOffset) !== null ? (
            <Button variant="outline" onPress={() => void browse(true)} disabled={read(busy)}>
              Load more records
            </Button>
          ) : null}
        </>
      )}
      <Preview />
    </Stack>
  );
}

function Preview() {
  const current = read(preview);
  if (!current) {
    return null;
  }
  return (
    <Stack gap="sm">
      <Heading level={3}>{current.title}</Heading>
      {read(section) === "browse" && /\.txt$/i.test(current.title) ? (
        <CodeView code={current.body} />
      ) : (
        <Markdown content={current.body} />
      )}
      {current.truncated ? (
        <Text muted size="xs">
          Showing the beginning of this file.
        </Text>
      ) : null}
      {current.nextOffset !== null ? (
        <Button variant="outline" onPress={() => void selectFile(read(selectedFile), true)}>
          Load more of this record
        </Button>
      ) : null}
    </Stack>
  );
}

export default function Panel() {
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading>Knowledge</Heading>
        <IconButton
          icon="refresh"
          label="Refresh knowledge"
          onPress={() => void refresh()}
          disabled={read(busy)}
        />
      </Row>
      {read(error) ? (
        <Callout
          tone="danger"
          title={read(files).length ? "Couldn’t complete that action" : "Knowledge unavailable"}
          icon="warning"
        >
          <Text>{read(error)}</Text>
        </Callout>
      ) : null}
      <Text muted size="xs">
        {remoteContextUnavailable()
          ? "Selected bot · another host"
          : read(botScope)
            ? (read(localBots).find((bot) => bot.id === read(botScope))?.name ?? "Bot Knowledge")
            : "Shared Knowledge"}
      </Text>
      <Tabs label="Knowledge sections" value={read(section)} onChange={changeSection}>
        <Tab value="browse" label="Browse" icon="folder">
          {read(section) === "browse" ? <Browse /> : null}
        </Tab>
        <Tab value="records" label="Records" icon="book">
          {read(section) === "records" ? <Browse records /> : null}
        </Tab>
        <Tab value="configure" label="Configure" icon="settings">
          <Configure />
        </Tab>
      </Tabs>
    </Stack>
  );
}
