import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import path from "node:path";
import { repoRoot } from "../helpers.js";

const EXPECTED_TOOLS = [
  "lla_open",
  "lla_detect",
  "lla_plan",
  "lla_inspect",
  "lla_evidence",
  "lla_test",
  "lla_unseal",
  "lla_recover",
  "lla_report",
  "lla_benchmark",
  "lla_doctor",
];

const EXPECTED_RESOURCES = ["lla://guides/architecture", "lla://guides/testing", "lla://guides/skill"];

describe("A11 MCP server over a real stdio handshake", () => {
  let client: Client;

  beforeAll(async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [path.join(repoRoot, "dist", "mcp", "server.js")],
      cwd: repoRoot,
      stderr: "pipe",
    });
    client = new Client({ name: "lla-test-client", version: "0.0.1" });
    await client.connect(transport);
  }, 60_000);

  afterAll(async () => {
    await client?.close();
  });

  it("advertises exactly the eleven typed tools", async () => {
    const listing = await client.listTools();
    const names = listing.tools.map((t) => t.name).sort();
    expect(names).toEqual([...EXPECTED_TOOLS].sort());
    for (const tool of listing.tools) {
      expect(tool.description, tool.name).toBeTruthy();
    }
  });

  it("serves the three guide resources with content", async () => {
    const listing = await client.listResources();
    const uris = listing.resources.map((r) => r.uri).sort();
    expect(uris).toEqual([...EXPECTED_RESOURCES].sort());
    const read = await client.readResource({ uri: "lla://guides/testing" });
    const first = read.contents[0] as { text?: string };
    expect(first.text && first.text.length).toBeGreaterThan(100);
  });

  it("runs the full tool chain against a protected fixture", async () => {
    const open = await client.callTool({
      name: "lla_open",
      arguments: { scopeId: "synthetic-lab", target: "fixtures/generated/development/dev-arith-protected.js" },
    });
    const openEnv = JSON.parse((open.content as { text: string }[])[0]!.text) as {
      status: string;
      data: { sessionId: string };
    };
    expect(openEnv.status).toBe("ok");
    const sessionId = openEnv.data.sessionId;

    const detect = await client.callTool({ name: "lla_detect", arguments: { sessionId } });
    const detectEnv = JSON.parse((detect.content as { text: string }[])[0]!.text) as {
      status: string;
      data: { classification: string };
    };
    expect(detectEnv.status).toBe("ok");
    expect(detectEnv.data.classification).toBe("confirmed");

    const tested = await client.callTool({ name: "lla_test", arguments: { sessionId, planId: "arith-plan" } });
    const testEnv = JSON.parse((tested.content as { text: string }[])[0]!.text) as {
      status: string;
      data: { run: { passed: number } };
    };
    expect(testEnv.status).toBe("ok");
    expect(testEnv.data.run.passed).toBe(10);
  }, 120_000);

  it("runs the sealed-container chain: open → unseal → test derived", async () => {
    const open = await client.callTool({
      name: "lla_open",
      arguments: { scopeId: "synthetic-lab", target: "fixtures/generated/development/dev-arith-sealed.bin" },
    });
    const openEnv = JSON.parse((open.content as { text: string }[])[0]!.text) as {
      status: string;
      data: { sessionId: string };
    };
    expect(openEnv.status).toBe("ok");

    const unsealed = await client.callTool({
      name: "lla_unseal",
      arguments: { sessionId: openEnv.data.sessionId, planId: "arith-plan" },
    });
    const unsealEnv = JSON.parse((unsealed.content as { text: string }[])[0]!.text) as {
      status: string;
      data: {
        files: { digestMatched: boolean | null }[];
        digests: { confirmed: number };
        derived: { sessionId: string } | null;
      };
    };
    expect(unsealEnv.status).toBe("ok");
    expect(unsealEnv.data.digests.confirmed).toBeGreaterThanOrEqual(1);
    expect(unsealEnv.data.files.some((f) => f.digestMatched === true)).toBe(true);
    expect(unsealEnv.data.derived).not.toBeNull();

    const tested = await client.callTool({
      name: "lla_test",
      arguments: { sessionId: unsealEnv.data.derived!.sessionId, planId: "arith-plan" },
    });
    const testEnv = JSON.parse((tested.content as { text: string }[])[0]!.text) as {
      status: string;
      data: { run: { passed: number; failed: number } };
    };
    expect(testEnv.status).toBe("ok");
    expect(testEnv.data.run.failed).toBe(0);
    expect(testEnv.data.run.passed).toBe(10);
  }, 120_000);

  it("returns structured errors for invalid arguments", async () => {
    const missing = await client.callTool({ name: "lla_detect", arguments: {} });
    const missingText = (missing.content as { text: string }[])[0]!.text;
    if (missingText.startsWith("{")) {
      expect((JSON.parse(missingText) as { status: string }).status).toBe("error");
    } else {
      expect(missing.isError).toBe(true);
    }

    const unknownSession = await client.callTool({ name: "lla_evidence", arguments: { sessionId: "s-does-not-exist" } });
    const unknownEnv = JSON.parse((unknownSession.content as { text: string }[])[0]!.text) as { status: string };
    expect(unknownEnv.status).toBe("error");

    const unknownTool = await client.callTool({ name: "lla_not_a_tool", arguments: {} });
    expect(unknownTool.isError).toBe(true);
  });

  it("doctor reports sandbox and registry state through the protocol", async () => {
    const doctor = await client.callTool({ name: "lla_doctor", arguments: {} });
    const env = JSON.parse((doctor.content as { text: string }[])[0]!.text) as {
      status: string;
      data: { sandbox: { workerPresent: boolean; probe: { available: boolean } }; fixtures: { manifestsPresent: boolean } };
    };
    expect(env.status).toBe("ok");
    expect(env.data.sandbox.workerPresent).toBe(true);
    expect(env.data.fixtures.manifestsPresent).toBe(true);
    expect(typeof env.data.sandbox.probe.available).toBe("boolean");
  }, 60_000);
});
