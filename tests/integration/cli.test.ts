import { describe, expect, it } from "vitest";
import { promises as fsp } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCli, parseEnvelope, repoRoot } from "../helpers.js";

const PROTECTED = "fixtures/generated/development/dev-arith-protected.js";
const MUTANT = "fixtures/generated/development/dev-arith-mutant.js";

describe("CLI exit codes and output", () => {
  it("doctor exits 0 with a structured envelope", () => {
    const result = runCli(["doctor"]);
    expect(result.status).toBe(0);
    const env = parseEnvelope(result.stdout);
    expect(env.status).toBe("ok");
    const data = env.data as { sandbox: { probe: { available: boolean } }; scopes: { ids: string[] } };
    expect(data.scopes.ids).toContain("synthetic-lab");
    expect(typeof data.sandbox.probe.available).toBe("boolean");
  }, 120_000);

  it("unknown scope exits 3 (refused)", () => {
    const result = runCli(["detect", "no-such-scope", PROTECTED]);
    expect(result.status).toBe(3);
    const env = parseEnvelope(result.stdout);
    expect(env.errorCode).toBe("OUT_OF_SCOPE");
  }, 120_000);

  it("passing test exits 0 and failing mutant exits 4", () => {
    const pass = runCli(["test", "synthetic-lab", PROTECTED, "arith-plan"]);
    expect(pass.status).toBe(0);
    const passEnv = parseEnvelope(pass.stdout);
    expect((passEnv.data as { run: { failed: number } }).run.failed).toBe(0);

    const fail = runCli(["test", "synthetic-lab", MUTANT, "arith-plan"]);
    expect(fail.status).toBe(4);
  }, 240_000);

  it("sandbox-disabled test exits 3", () => {
    const result = runCli(["test", "synthetic-lab", PROTECTED, "arith-plan"], { LLA_SANDBOX: "off" });
    expect(result.status).toBe(3);
    const env = parseEnvelope(result.stdout);
    expect(env.errorCode).toBe("SANDBOX_UNAVAILABLE");
  }, 120_000);

  it("benchmark writes machine-readable JSONL with attempts and a summary", async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "lla-jsonl-"));
    try {
      const jsonlPath = path.join(dir, "run.jsonl");
      const result = runCli(["benchmark", "--jsonl", jsonlPath]);
      expect(result.status).toBe(0);
      const lines = (await fsp.readFile(jsonlPath, "utf8")).trim().split("\n");
      const records = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
      const attempts = records.filter((r) => r.record === "attempt");
      const summaries = records.filter((r) => r.record === "summary");
      expect(attempts.length).toBeGreaterThanOrEqual(16);
      expect(summaries.length).toBe(1);
      expect(attempts.every((r) => r.mode === "offline-mock" && r.tokensMeasured === null)).toBe(true);
    } finally {
      await fsp.rm(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

describe("CLI workspace defaults", () => {
  it("resolves default scope and fixtures directories from the repository cwd", async () => {
    const result = runCli(["detect", "synthetic-lab", "fixtures/generated/development/dev-arith-clean.js"]);
    expect(result.status).toBe(0);
    const env = parseEnvelope(result.stdout);
    expect(env.status).toBe("ok");
    const hasManifest = await fsp
      .access(path.join(repoRoot, "fixtures", "manifests", "lab.json"))
      .then(() => true)
      .catch(() => false);
    expect(hasManifest).toBe(true);
  }, 120_000);
});
