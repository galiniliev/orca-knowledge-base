import { defineCheck } from "orca/testing";

const binding = {
  vaultId: "123e4567-e89b-42d3-a456-426614174000",
  folder: "/seeded/knowledge",
  state: "ready",
  revision: 1,
  writesEnabled: true,
};
const records = {
  records: [
    {
      id: "garden-project",
      title: "Community garden",
      path: "projects/community-garden.md",
      revision: 1,
      hash: "0123456789abcdef",
      kind: "page",
      type: "project",
    },
    {
      id: "garden-season",
      title: "Season planning",
      path: "wiki/planning/season.md",
      revision: 1,
      hash: "0123456789abcdef",
      kind: "page",
      type: "analysis",
    },
    {
      id: "garden-preference",
      title: "The Seedling demo uses short answers",
      path: "claims/0702c39a-379c-4907-bac3-0f242960fc1e.md",
      revision: 1,
      hash: "0123456789abcdef",
      kind: "claim",
      type: "preference",
    },
  ],
  total: 3,
  nextOffset: null,
  snapshot: "0".repeat(64),
  coverage: { complete: true },
};

export default defineCheck({
  "folder not configured": { requests: { "knowledge.bots": [], "knowledge.binding": null } },
  "configured folder": {
    requests: {
      "knowledge.bots": [],
      "knowledge.binding": binding,
      "knowledge.workspace": { id: "seeded-workspace", name: "Fixture workspace" },
      "knowledge.files": [
        { path: "guides", folder: true },
        { path: "README.md", folder: false },
      ],
    },
  },
  "saved records": {
    persisted: { plugin: {}, workspace: { section: "records" } },
    requests: { "knowledge.bots": [], "knowledge.binding": binding, "knowledge.browse": records },
  },
  "configure folder": {
    persisted: { plugin: {}, workspace: { section: "configure" } },
    requests: {
      "knowledge.binding": null,
      "knowledge.bots": [{ id: "seeded-bot", name: "Fixture bot" }],
    },
  },
});
