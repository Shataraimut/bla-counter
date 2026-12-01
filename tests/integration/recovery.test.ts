import { describe, expect, it } from "vitest";
import { promises as fsp } from "node:fs";
import path from "node:path";
import os from "node:os";
import { BlcService } from "../../dist/core/service.js";
import { repoRoot } from "../helpers.js";

interface RecoverData {
  recoveredPath: string;
  originalBytes: number;
  recoveredBytes: number;
  removedBytes: number;
  acceptedDeletions: number;
  rounds: number;
  gridSize: number;
  verification: { total: number; passed: number; failed: number; timedOut: number };
}

function service(recoveryDir: string): BlcService {
  return new BlcService({
    scopeDir: path.join(repoRoot, "fixtures", "scopes"),
    fixturesDir: path.join(repoRoot, "fixtures"),
    recoveryDir,
  });
}

describe("A14 counterfactual recovery on real BLA artifacts", () => {
  it("recovers seed-1 arith-balanced with full plan verification", async () => {
    const outDir = await fsp.mkdtemp(path.join(os.tmpdir(), "lla-recover-test-"));
    try {
      const svc = service(outDir);
      const target = path.join(repoRoot, "fixtures", "upstream", "bla-3.7.0", "seed-1", "arith-balanced.js");
      const opened = await svc.open({ scopeId: "synthetic-lab", target });
      expect(opened.status).toBe("ok");
      const sessionId = (opened.data as { sessionId: string }).sessionId;
      const recovered = await svc.recover({ sessionId, planId: "arith-plan" });
      expect(recovered.status).toBe("ok");
      const data = recovered.data as RecoverData;
      expect(data.verification.total).toBe(10);
      expect(data.verification.passed).toBe(10);
      expect(data.verification.failed).toBe(0);
      expect(data.verification.timedOut).toBe(0);
      expect(data.acceptedDeletions).toBeGreaterThan(0);
      expect(data.recoveredBytes).toBeLessThan(data.originalBytes);
      expect(data.recoveredBytes / data.originalBytes).toBeLessThan(0.35);
      const slice = await fsp.readFile(data.recoveredPath, "utf8");
      expect(slice).toContain("arith");
    } finally {
      await fsp.rm(outDir, { recursive: true, force: true }).catch(() => {});
    }
  }, 300_000);

  it("recovers seed-2 arith-bankrupt down to the payload-bearing slice", async () => {
    const outDir = await fsp.mkdtemp(path.join(os.tmpdir(), "lla-recover-test-"));
    try {
      const svc = service(outDir);
      const target = path.join(repoRoot, "fixtures", "upstream", "bla-3.7.0", "seed-2", "arith-bankrupt.js");
      const opened = await svc.open({ scopeId: "synthetic-lab", target });
      expect(opened.status).toBe("ok");
      const sessionId = (opened.data as { sessionId: string }).sessionId;
      const recovered = await svc.recover({ sessionId, planId: "arith-plan" });
      expect(recovered.status).toBe("ok");
      const data = recovered.data as RecoverData;
      expect(data.verification.passed).toBe(10);
      expect(data.acceptedDeletions).toBeGreaterThan(0);
      expect(data.recoveredBytes / data.originalBytes).toBeLessThan(0.4);
      const slice = await fsp.readFile(data.recoveredPath, "utf8");
      expect(slice).toContain("module.exports");
    } finally {
      await fsp.rm(outDir, { recursive: true, force: true }).catch(() => {});
    }
  }, 600_000);

  it("refuses recovery for an unknown session", async () => {
    const outDir = await fsp.mkdtemp(path.join(os.tmpdir(), "lla-recover-test-"));
    try {
      const svc = service(outDir);
      const env = await svc.recover({ sessionId: "s-missing", planId: "arith-plan" });
      expect(env.status).toBe("error");
    } finally {
      await fsp.rm(outDir, { recursive: true, force: true }).catch(() => {});
    }
  });
});
