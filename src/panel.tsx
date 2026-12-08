import { folderTree } from "./file-tree";
import {
  Button,
  Callout,
  EmptyState,
  Heading,
  host,
  IconButton,
  Input,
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
  pickFolder,
  loadBots,
  localBots,
  pickingFolder,
  botScope,
  searchRecords,
  busy,
  connect,
  changeSection,
  binding,
  create,
  directories,
  error,
  folder,
  openWorkspace,
  incomplete,
  query,
  selectedFile,
  expandedFolders,
  selectFile,
  toggleDirectory,
  refresh,
  remoteContextUnavailable,
  setSelectedBot,
  type SelectedBot,
  fileOpenNotice,
  section,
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
        {read(botScope)
          ? "Choose an absolute folder dedicated to this bot. To use the same folder with multiple bots, choose Shared Knowledge above."
          : "Choose the absolute folder that connected bots share. Configure this folder here once, not separately for each bot."}
      </Text>
      <Input
        label="Folder path"
        value={read(folder)}
        onChange={(value) => set(folder, value)}
        placeholder="Absolute path to your knowledge folder"
        disabled={read(busy)}
      />
      {host.has("files.pickDirectory") ? (
        <Button
          variant="outline"
          icon="folder"
          disabled={read(busy) || read(pickingFolder)}
          onPress={() => void pickFolder()}
        >
          Browse folder…
        </Button>
      ) : null}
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
        disabled={read(busy) || read(pickingFolder) || !read(folder).trim()}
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

function Browse({ records = false }: { records?: boolean }) {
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
  const searchLabel = selected.browseOnly ? "Search file names" : "Search records";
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
          Existing vault · read-only
        </Text>
      ) : null}
      {records ? (
        <>
          <Row gap="xs">
            <Input
              label={searchLabel}
              labelHidden
              placeholder={searchLabel}
              value={read(query)}
              onChange={(value) => set(query, value)}
              onSubmit={() => void searchRecords()}
            />
            <IconButton
              icon="search"
              label={searchLabel}
              onPress={() => void searchRecords()}
              disabled={read(busy)}
            />
          </Row>
          {read(incomplete) ? (
            <Callout tone="warning" title="Some records need attention" icon="warning">
              <Text>
                Some files are invalid or withheld. Review the folder’s validation issues before
                relying on a search miss.
              </Text>
            </Callout>
          ) : null}
        </>
      ) : null}
      {read(directories).get("")?.length ? (
        <Tree
          label={records ? "Knowledge records" : "Knowledge files"}
          items={folderTree(read(directories), read(expandedFolders))}
          selected={read(selectedFile)}
          expanded={read(expandedFolders)}
          onToggle={({ key, expanded }) => toggleDirectory(key, expanded)}
          onSelect={activateFile}
          onAction={activateFile}
        />
      ) : read(busy) ? (
        <Text muted>{records ? "Loading records…" : "Loading files…"}</Text>
      ) : read(directories).has("") ? (
        <EmptyState
          icon="book"
          title={records && read(query).trim() ? "No matches" : "No files or folders"}
        />
      ) : null}
      {read(fileOpenNotice) ? <Text muted size="xs">{read(fileOpenNotice)}</Text> : null}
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
          title={read(directories).has("") ? "Couldn’t complete that action" : "Knowledge unavailable"}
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
