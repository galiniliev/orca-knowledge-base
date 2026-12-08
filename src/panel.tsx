import { knowledgeFileTree } from "./file-tree";
import {
  Button,
  Callout,
  CodeView,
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
  changeSection,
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
        placeholder="Leave blank for shared Knowledge"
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

function Browse({ records = false }: { records?: boolean }) {
  const itemType = records ? "records" : "files";
  const searchLabel = records ? "Search records" : "Filter files by name";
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
  return (
    <Stack gap="md">
      <Text muted size="xs">
        {selected.folder}
      </Text>
      {selected.browseOnly ? (
        <Text muted size="xs">
          Existing vault · agent tools off
        </Text>
      ) : null}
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
        <Callout
          tone="warning"
          title={records ? "Some records need attention" : "Folder listing is partial"}
          icon="warning"
        >
          <Text>
            {records
              ? "Some files are invalid or withheld. Review the folder’s validation issues before relying on a search miss."
              : "This view is limited to 200 matches and skips very deep folders. Filter by name to narrow the list."}
          </Text>
        </Callout>
      ) : null}
      <Text muted size="xs">
        {read(files).length} of {read(total)} {itemType} · read-only
      </Text>
      {read(files).length ? (
        <Tree
          label={records ? "Knowledge records" : "Knowledge files"}
          items={knowledgeFileTree(read(files))}
          selected={read(selectedFile)}
          expanded={read(expandedFolders)}
          onToggle={({ key, expanded }) => toggleFolder(key, expanded)}
          onSelect={({ key }) => void selectFile(key)}
          onAction={({ key }) => void selectFile(key)}
        />
      ) : read(busy) ? (
        <Text muted>Loading {itemType}…</Text>
      ) : (
        <EmptyState
          icon="book"
          title={
            read(query).trim()
              ? `No matching ${itemType}`
              : records
                ? "No saved records yet"
                : "No Markdown or text files"
          }
          description={
            records
              ? "Pages saved through Knowledge appear here."
              : "Browse shows .md, .markdown, and .txt files. Pages saved through Knowledge are under Records."
          }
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
      {read(botScope) ? (
        <Text muted size="xs">
          Bot: {read(botScope)}
        </Text>
      ) : (
        <Text muted size="xs">
          Shared Knowledge
        </Text>
      )}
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
