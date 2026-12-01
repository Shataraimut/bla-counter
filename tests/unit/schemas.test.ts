import { createHash } from "node:crypto";
import { promises as fsp } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { readJson, repoRoot, ensureFixtures } from "../helpers.js";
import {
  EMPTY_USAGE,
  envelopeSchema,
  fixtureEntrySchema,
  labManifestSchema,
  plansRegistrySchema,
  scopeFileSchema,
  canonicalize,
  errorCodeSchema,
  type LabManifest,
  type PlansRegistry,
} from "../../dist/core/schemas.js";
import { makeEnvelope } from "../../dist/core/report.js";

ensureFixtures();

describe("schemas and frozen corpus", () => {
  it("validates the generated lab manifest, plans registry and scope file", async () => {
    const manifest = await readJson<unknown>("manifests/lab.json");
    const parsed = labManifestSchema.safeParse(manifest);
    expect(parsed.success).toBe(true);
    const plans = await readJson<unknown>("plans/plans.json");
    const plansParsed = plansRegistrySchema.safeParse(plans);
    expect(plansParsed.success).toBe(true);
    const scopeRaw = JSON.parse(await fsp.readFile(path.join(repoRoot, "fixtures", "scopes", "lab.json"), "utf8"));
    const scopeParsed = scopeFileSchema.safeParse(scopeRaw);
    expect(scopeParsed.success).toBe(true);
    expect(scopeParsed.success && scopeParsed.data.networkAllowed).toBe(false);
  });

  it("keeps every manifest hash equal to the bytes on disk", async () => {
    const manifest = await readJson<LabManifest>("manifests/lab.json");
    for (const entry of manifest.entries) {
      fixtureEntrySchema.parse(entry);
      const bytes = await fsp.readFile(path.join(repoRoot, "fixtures", entry.path));
      const sha = createHash("sha256").update(bytes).digest("hex");
      expect(sha, entry.fixtureId).toBe(entry.sha256);
    }
  });

  it("keeps the test vector hash reproducible from the plans", async () => {
    const plans = await readJson<PlansRegistry>("plans/plans.json");
    const manifest = await readJson<LabManifest>("manifests/lab.json");
    const recomputed = createHash("sha256")
      .update(JSON.stringify(plans.plans.map((p) => ({ planId: p.planId, assertions: p.assertions }))))
      .digest("hex");
    expect(recomputed).toBe(manifest.testVectorSha256);
  });

  it("freezes the exact error-code set including the documented TARGET_CHANGED extension", () => {
    expect(errorCodeSchema.options).toEqual([
      "OUT_OF_SCOPE",
      "BUDGET_EXCEEDED",
      "UNSUPPORTED_FORMAT",
      "MALFORMED_INPUT",
      "SANDBOX_UNAVAILABLE",
      "INVALID_CURSOR",
      "TEST_NOT_APPROVED",
      "TARGET_CHANGED",
    ]);
  });

  it("round-trips a canonical envelope through the envelope schema", () => {
    const schema = envelopeSchema(z.object({ value: z.number() }));
    const env = makeEnvelope({ status: "ok", data: { value: 1 }, usage: EMPTY_USAGE, warnings: [] });
    const parsed = schema.safeParse(env);
    expect(parsed.success).toBe(true);
    const bad = schema.safeParse({ ...env, schemaVersion: "2.0" });
    expect(bad.success).toBe(false);
    expect(canonicalize({ b: 1, a: [2, 3] })).toBe(canonicalize({ a: [2, 3], b: 1 }));
  });
});
