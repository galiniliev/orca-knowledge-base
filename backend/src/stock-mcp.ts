import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { isAbsolute } from "node:path";

const { createStockStore } = require("./stock-store.cjs");

async function main() {
  const [profile, ...rest] = process.argv.slice(2);
  if (!profile || !isAbsolute(profile) || rest.length) {
    throw new Error("Usage: node mcp.cjs /absolute/path/to/orca-profile");
  }
  const store = createStockStore(profile);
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
      async (input) => {
        try {
          const result = await store.call({ operation: "query", input: { ...input, operation } });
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
  const transport = new StdioServerTransport();
  await server.connect(transport);
  transport.onclose = () => void store.close();
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
