import { promises as fsp } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { TOOL_VERSION, type Envelope } from "../core/schemas.js";
import { createDefaultService } from "../core/service.js";

const GUIDE_CAP = 256 * 1024;

const repoFile = (relative: string): URL => new URL(`../../${relative}`, import.meta.url);

function envelopeContent(env: Envelope<unknown>) {
  return { content: [{ type: "text" as const, text: JSON.stringify(env) }] };
}

async function readGuide(relative: string): Promise<string> {
  const filePath = fileURLToPath(repoFile(relative));
  try {
    const raw = await fsp.readFile(filePath, "utf8");
    if (raw.length > GUIDE_CAP) {
      return raw.slice(0, GUIDE_CAP) + "\n\n[truncated at the guide size cap]";
    }
    return raw;
  } catch {
    return `guide not available in this installation: ${relative}`;
  }
}

export async function createMcpServer(): Promise<McpServer> {
  const service = createDefaultService();
  const server = new McpServer({ name: "lla", version: TOOL_VERSION });

  server.registerTool(
    "lla_open",
    {
      description: "Admit an owner-authorized target under a registered scope. Returns a session id bounding every later call.",
      inputSchema: { scopeId: z.string().min(1).max(64), target: z.string().min(1).max(1024) },
    },
    async (args) => envelopeContent(await service.open(args)),
  );

  server.registerTool(
    "lla_detect",
    {
      description: "Classify structural protection indicators for the admitted target (confirmed/suspected/unknown/no_indicators_observed).",
      inputSchema: { sessionId: z.string().min(1).max(128) },
    },
    async (args) => envelopeContent(await service.detect(args)),
  );

  server.registerTool(
    "lla_plan",
    {
      description: "Map an analysis question to enumerated, scope-approved read-only operations with obligations and a byte estimate.",
      inputSchema: { sessionId: z.string().min(1).max(128), question: z.string().min(1).max(512) },
    },
    async (args) => envelopeContent(await service.plan(args)),
  );

  server.registerTool(
    "lla_inspect",
    {
      description: "Run the format adapter and integrity audit for the admitted target; every finding becomes addressable evidence.",
      inputSchema: { sessionId: z.string().min(1).max(128) },
    },
    async (args) => envelopeContent(await service.inspect(args)),
  );

  server.registerTool(
    "lla_evidence",
    {
      description: "Page through the evidence ledger with a signed cursor bound to this session and snapshot.",
      inputSchema: { sessionId: z.string().min(1).max(128), cursor: z.string().max(2048).optional() },
    },
    async (args) => envelopeContent(await service.evidence(args)),
  );

  server.registerTool(
    "lla_test",
    {
      description: "Execute the registered fixture plan for the admitted target inside the sandboxed worker and compare against the independent oracle.",
      inputSchema: { sessionId: z.string().min(1).max(128), planId: z.string().min(1).max(64) },
    },
    async (args) => envelopeContent(await service.test(args)),
  );

  server.registerTool(
    "lla_unseal",
    {
      description: "Statically unseal a containerized target: extract asar/zip/raw blobs, decrypt sealed JavaScript with keys harvested from the artifact itself, confirm declared digests, and register the recovered plaintext as a derived fixture for lla_test and lla_recover. The sealed original is never modified.",
      inputSchema: { sessionId: z.string().min(1).max(128), planId: z.string().min(1).max(64) },
    },
    async (args) => envelopeContent(await service.unseal(args)),
  );

  server.registerTool(
    "lla_recover",
    {
      description: "Counterfactually eliminate dead and decoy code from the admitted target, write a recovered slice, and verify it against the registered oracle plan.",
      inputSchema: { sessionId: z.string().min(1).max(128), planId: z.string().min(1).max(64) },
    },
    async (args) => envelopeContent(await service.recover(args)),
  );

  server.registerTool(
    "lla_report",
    {
      description: "Assemble the bounded evidence-bound report, including validated claims and paginated evidence.",
      inputSchema: { sessionId: z.string().min(1).max(128), cursor: z.string().max(2048).optional() },
    },
    async (args) => envelopeContent(await service.report(args)),
  );

  server.registerTool(
    "lla_benchmark",
    {
      description: "Run the offline deterministic detection benchmark over a frozen fixture manifest. Never labels mock results as live.",
      inputSchema: { manifestPath: z.string().min(1).max(1024).optional() },
    },
    async (args) => envelopeContent(await service.benchmark(args)),
  );

  server.registerTool(
    "lla_doctor",
    {
      description: "Report runtime environment, sandbox probe result, scope registry and fixture presence.",
      inputSchema: {},
    },
    async () => envelopeContent(await service.doctor()),
  );

  server.registerResource(
    "lla-architecture-guide",
    "lla://guides/architecture",
    { title: "BLA architecture notes", description: "Upstream reading order and module-to-counter map.", mimeType: "text/markdown" },
    async () => ({
      contents: [
        {
          uri: "lla://guides/architecture",
          mimeType: "text/markdown",
          text: await readGuide("references/BLA-ARCHITECTURE.md"),
        },
      ],
    }),
  );

  server.registerResource(
    "lla-testing-guide",
    "lla://guides/testing",
    { title: "LLA testing protocol", description: "Acceptance suite A01-A12 and metric definitions.", mimeType: "text/markdown" },
    async () => ({
      contents: [
        {
          uri: "lla://guides/testing",
          mimeType: "text/markdown",
          text: await readGuide("references/TESTING.md"),
        },
      ],
    }),
  );

  server.registerResource(
    "lla-skill-guide",
    "lla://guides/skill",
    { title: "LLA agent skill", description: "Runtime workflow for analysis agents using the MCP tools.", mimeType: "text/markdown" },
    async () => ({
      contents: [
        {
          uri: "lla://guides/skill",
          mimeType: "text/markdown",
          text: await readGuide("SKILL.md"),
        },
      ],
    }),
  );

  return server;
}

export async function startMcpServer(): Promise<void> {
  const server = await createMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write("lla mcp server ready on stdio\n");
}

const directRun =
  typeof process.argv[1] === "string" && import.meta.url === pathToFileURL(process.argv[1]).href;

if (directRun) {
  startMcpServer().catch((err) => {
    process.stderr.write(`lla mcp failed: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
