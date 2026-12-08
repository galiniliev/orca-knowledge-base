import { defineCheck } from "orca/testing";

const binding = {
  vaultId: "123e4567-e89b-42d3-a456-426614174000",
  folder: "/seeded/knowledge",
  state: "ready",
  revision: 1,
  writesEnabled: true,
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
    requests: {
      "knowledge.bots": [],
      "knowledge.binding": binding,
      "knowledge.recordFolder": { entries: [{ path: "projects", folder: true }], complete: true },
    },
  },
  "configure folder": {
    persisted: { plugin: {}, workspace: { section: "configure" } },
    requests: {
      "knowledge.binding": null,
      "knowledge.bots": [{ id: "seeded-bot", name: "Fixture bot" }],
    },
  },
});
