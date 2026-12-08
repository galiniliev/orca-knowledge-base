import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { isAbsolute } from "node:path";
import { knowledgeQuerySchema } from "orca-build:src/shared/knowledge/knowledge-query";

const { createStockStore } = require("./stock-store.cjs");

async function main() {
  const [profile, flag, botId, ...rest] = process.argv.slice(2);
  const shared = rest.length === 1 && rest[0] === "--shared";
  if (
    !profile ||
    !isAbsolute(profile) ||
    (rest.length > 0 && !shared) ||
    (flag !== undefined && (flag !== "--bot" || !botId))
  ) {
    throw new Error(
      "Usage: node mcp.cjs /absolute/path/to/orca-profile [--bot <bot-id> [--shared]]",
    );
  }
  const store = createStockStore(profile, botId, { shared });
  const server = new McpServer(
    { name: "orca-knowledge", version: "0.1.0" },
    {
      instructions:
        "Before planning a coding change, search for relevant prior decisions and worked examples. Read the best result and verify its evidence against the current repository before acting.",
    },
  );
  const tool = (name: string, description: string, inputSchema: z.ZodRawShape, operation: string) =>
    server.registerTool(
      name,
      { description, inputSchema, annotations: { readOnlyHint: true } },
      async (input, { signal }) => {
        try {
          const result = await store.query({ ...input, operation }, signal);
          return { content: [{ type: "text", text: JSON.stringify(result) }] };
        } catch (error) {
          return {
            isError: true,
            content: [
              { type: "text", text: error instanceof Error ? error.message : String(error) },
            ],
          };
        }
      },
    );
  const id = z.string().min(1).max(200);
  const hash = z.string().regex(/^[a-f0-9]{16,64}$/);

  const queryTool = (
    operation:
      | "lookup"
      | "grep"
      | "records"
      | "record"
      | "connections"
      | "evidence_read"
      | "timeline",
    name: string,
    description: string,
    limits: z.ZodRawShape = {},
  ) => {
    const schema = knowledgeQuerySchema.options.find(
      (option) => option.shape.operation.value === operation,
    );
    if (!schema) {
      throw new Error(`Missing Knowledge query schema: ${operation}`);
    }
    const { operation: _operation, ...fields } = schema.shape;
    tool(name, description, { ...fields, ...limits }, operation);
  };
  const limit = z.number().int().min(1).max(15).default(10);
  queryTool(
    "grep",
    "knowledge_search",
    "Find Knowledge records by keyword. Use the returned snapshot when requesting another page.",
    { limit },
  );
  queryTool(
    "lookup",
    "knowledge_lookup",
    "Resolve an exact record ID, full title, or alias. Check for ambiguity before choosing a record.",
  );
  queryTool(
    "records",
    "knowledge_records",
    "List records with filters and pagination. Check coverage and continue with the returned snapshot before concluding that a record is absent.",
    { limit },
  );
  queryTool(
    "record",
    "knowledge_read",
    "Read a record and its evidence references. Continue at nextOffset using the returned hash.",
    { maxChars: z.number().int().min(1).max(3000).default(3000) },
  );
  queryTool(
    "connections",
    "knowledge_connections",
    "List explicit relationships, claims, links, or backlinks for a record ID.",
    { limit },
  );
  queryTool(
    "timeline",
    "knowledge_timeline",
    "Find records by structured dates. Use YYYY-MM-DD or an ISO timestamp with timezone; prose dates do not count.",
    { limit },
  );
  queryTool(
    "evidence_read",
    "knowledge_evidence",
    "Read a verified passage from a record’s retained evidence.",
  );
  const page = z.strictObject({
    requestId: z.uuid().describe("Generate once and reuse only when retrying the same save."),
    title: z.string().trim().min(1).max(200),
    type: z
      .string()
      .min(1)
      .max(64)
      .default("project")
      .describe("Declared page type; defaults to project."),
    body: z.string().trim().min(1).max(48000),
    id: id.optional(),
    expectedRevision: z.number().int().positive().optional(),
    expectedHash: hash.optional(),
  });
  server.registerTool(
    "knowledge_save_page",
    {
      description:
        "Save a Knowledge page when enabled by the owner. For edits, pass the ID, revision and hash from a prior read. Save decisions or analysis as pages, not as verified claims. Do not save secrets.",
      inputSchema: page,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (input, { signal }) => {
      try {
        const receipt = await store.savePage(input, signal);
        return {
          isError: receipt.state !== "published",
          content: [{ type: "text", text: JSON.stringify(receipt) }],
        };
      } catch (error) {
        return {
          isError: true,
          content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
        };
      }
    },
  );
  const transport = new StdioServerTransport();
  transport.onclose = () => {
    void store.close();
  };
  await server.connect(transport);
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
