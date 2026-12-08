import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { isAbsolute } from "node:path";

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
  const offset = z.number().int().nonnegative().optional();
  const hash = z.string().regex(/^[a-f0-9]{16,64}$/);
  const id = z.string().min(1).max(200);
  tool(
    "knowledge_search",
    "Find Knowledge records by keyword. Use the returned snapshot when requesting another page.",
    {
      query: z.string().min(1).max(500),
      limit: z.number().int().min(1).max(15).default(10),
      offset,
      snapshot: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    },
    "grep",
  );
  tool(
    "knowledge_read",
    "Read a record and its evidence references. Continue at nextOffset using the returned hash.",
    {
      id,
      expectedHash: hash.optional(),
      offset,
      maxChars: z.number().int().min(1).max(3000).default(3000),
    },
    "record",
  );
  tool(
    "knowledge_evidence",
    "Read a verified passage from a record’s retained evidence.",
    {
      id,
      expectedHash: hash,
      evidenceIndex: z.number().int().nonnegative(),
      offset,
    },
    "evidence_read",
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
