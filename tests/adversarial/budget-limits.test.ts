import { describe, expect, it } from "vitest";
import { promises as fsp } from "node:fs";
import { admitTarget, loadScopeRegistry } from "../../dist/core/admission.js";
import { fitEnvelope, makeEnvelope } from "../../dist/core/report.js";
import { EMPTY_USAGE } from "../../dist/core/schemas.js";
import { BlcError } from "../../dist/core/errors.js";
import { makeTempLab } from "../helpers.js";

describe("A02 budget enforcement", () => {
  it("refuses a target over the per-file byte ceiling before reading it whole", async () => {
    const lab = await makeTempLab();
    try {
      const big = await lab.write("targets/big.js", "// pad\n".repeat(4000));
      const registry = await loadScopeRegistry(lab.scopeDir);
      const loaded = registry.get("synthetic-temp")!;
      try {
        await admitTarget(loaded, big, { maxTargetBytes: 1024, charge: () => {} });
        expect.unreachable("oversized target must be refused");
      } catch (err) {
        expect(err).toBeInstanceOf(BlcError);
        expect((err as BlcError).code).toBe("BUDGET_EXCEEDED");
        expect((err as BlcError).detail.maxTargetBytes).toBe(1024);
      }
    } finally {
      await lab.cleanup();
    }
  });

  it("bounds response size by stripping detail, halving items, then nulling data", () => {
    const items = Array.from({ length: 60 }, (_, i) => ({
      id: `ev-${i}`,
      kind: "parser-observation",
      locator: `loc-${i}`,
      summary: "x".repeat(120),
      detail: { blob: "y".repeat(400) },
    }));
    const env = makeEnvelope({ status: "ok", data: { items }, usage: EMPTY_USAGE });
    const tight = fitEnvelope(env, 8192);
    const bytes = Buffer.byteLength(JSON.stringify(tight), "utf8");
    expect(bytes).toBeLessThanOrEqual(8192);
    expect(Math.abs(bytes - tight.usage.outputBytes!)).toBeLessThanOrEqual(8);
    expect((tight.data as { items: unknown[] }).items.length).toBeGreaterThanOrEqual(1);

    const impossible = fitEnvelope(env, 64);
    expect(impossible.data).toBeNull();
    expect(impossible.status).toBe("partial");
  });

  it("keeps usage accounting monotone across a clamp", async () => {
    const lab = await makeTempLab();
    try {
      const target = await lab.write("targets/small.js", "module.exports = {};\n");
      const registry = await loadScopeRegistry(lab.scopeDir);
      const loaded = registry.get("synthetic-temp")!;
      let charged = 0;
      await admitTarget(loaded, target, { maxTargetBytes: 1 << 20, charge: (n) => (charged += n) });
      const size = (await fsp.stat(target)).size;
      expect(charged).toBe(size);
    } finally {
      await lab.cleanup();
    }
  });
});
