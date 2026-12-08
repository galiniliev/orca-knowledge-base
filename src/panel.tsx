import { knowledgeFileTree } from "./file-tree";
import {
  Button,
  Callout,
  EmptyState,
  Heading,
  IconButton,
  Input,
  Markdown,
  read,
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
  botDraft,
  botScope,
  browse,
  busy,
  connect,
  binding,
  create,
  error,
  files,
  folder,
  nextOffset,
  notice,
  incomplete,
  query,
  selectedFile,
  expandedFolders,
  selectFile,
  toggleFolder,
  refresh,
  preview,
  section,
  total,
  writesEnabled,
} from "./state";

export function setup(): void {
  void refresh();
}

function Configure() {
  const selected = read(binding);
  return (
    <Stack gap="md">
      <Input
        label="Bot ID (optional)"
        value={read(botDraft)}
        onChange={(value) => set(botDraft, value)}
        placeholder="Leave blank for the profile folder"
        disabled={read(busy)}
      />
      <Button
        variant="outline"
        onPress={applyBotScope}
        disabled={read(busy) || read(botDraft).trim() === read(botScope)}
      >
        Select Knowledge folder scope
      </Button>
      <Heading level={3}>
        {read(botScope) ? "Bot Knowledge folder" : "Profile Knowledge folder"}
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
        disabled={read(busy)}
      />
      <Button
        onPress={() => void connect()}
        disabled={read(busy) || !read(folder).trim() || read(botDraft).trim() !== read(botScope)}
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
    </Stack>
  );
}

function Browse() {
  const selected = read(binding);
  if (!selected) {
    return (
      <Stack gap="md">
        <EmptyState
          icon="book"
          title="No knowledge folder connected"
          description="Connect a folder to browse its evidence-backed records."
        />
        <Button onPress={() => set(section, "configure")}>Connect knowledge folder</Button>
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
  return (
    <Stack gap="md">
      <Row gap="xs">
        <Input
          label="Search knowledge"
          labelHidden
          placeholder="Search knowledge"
          value={read(query)}
          onChange={(value) => set(query, value)}
          onSubmit={() => void browse()}
        />
        <IconButton
          icon="search"
          label="Search knowledge"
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
            Some files are invalid or withheld. Review the folder’s validation issues before relying
            on a search miss.
          </Text>
        </Callout>
      ) : null}
      <Text muted size="xs">
        {read(files).length} of {read(total)} records · read-only
      </Text>
      {read(files).length ? (
        <Tree
          label="Knowledge files"
          items={knowledgeFileTree(read(files))}
          selected={read(selectedFile)}
          expanded={read(expandedFolders)}
          onToggle={({ key, expanded }) => toggleFolder(key, expanded)}
          onSelect={({ key }) => void selectFile(key)}
          onAction={({ key }) => void selectFile(key)}
        />
      ) : (
        <EmptyState
          icon="book"
          title={read(query).trim() ? "No matching records" : "No current records yet"}
          description="Records in the connected folder appear here."
        />
      )}
      {read(nextOffset) !== null ? (
        <Button variant="outline" onPress={() => void browse(true)} disabled={read(busy)}>
          Load more files
        </Button>
      ) : null}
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
      <Markdown content={current.body} />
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
      {read(botScope) ? (
        <Text muted size="xs">
          Bot: {read(botScope)}
        </Text>
      ) : null}
      <Tabs
        label="Knowledge sections"
        value={read(section)}
        onChange={(value) => set(section, value)}
      >
        <Tab value="browse" label="Browse" icon="folder">
          <Browse />
        </Tab>
        <Tab value="configure" label="Configure" icon="settings">
          <Configure />
        </Tab>
      </Tabs>
    </Stack>
  );
}
