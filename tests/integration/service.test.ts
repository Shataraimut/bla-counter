import { describe, expect, it } from "vitest";
import { promises as fsp } from "node:fs";
import path from "node:path";
import { BlcService } from "../../dist/core/service.js";
import { makeTempLab, copyGenerated, generatedPath, repoRoot } from "../helpers.js";

function labService(overrides: { sandboxEnabled?: boolean } = {}): BlcService {
  return new BlcService({
    scopeDir: path.join(repoRoot, "fixtures", "scopes"),
    fixturesDir: path.join(repoRoot, "fixtures"),
    ...overrides,
  });
}

interface LifecycleClaim {
  statement: string;
  state: string;
  counterEvidenceIds: string[];
}

describe("A07 sandboxed behavioral testing lifecycle", () => {
  it("runs open -> detect -> plan -> inspect -> test -> evidence -> report on a protected fixture", async () => {
    const service = labService();
    const target = generatedPath("development/dev-arith-protected.js");

    const opened = await service.open({ scopeId: "synthetic-lab", target });
    expect(opened.status).toBe("ok");
    const sessionId = (opened.data as { sessionId: string }).sessionId;

    const detected = await service.detect({ sessionId });
    expect(detected.status).toBe("ok");
    expect((detected.data as { classification: string }).classification).toBe("confirmed");

    const planned = await service.plan({ sessionId, question: "verify behavior against the oracle" });
    expect(planned.status).toBe("ok");

    const inspected = await service.inspect({ sessionId });
    expect(inspected.status).toBe("ok");

    const tested = await service.test({ sessionId, planId: "arith-plan" });
    expect(tested.status).toBe("ok");
    const run = (tested.data as { run: { passed: number; failed: number; timedOut: number; results: { status: string }[] } }).run;
    expect(run.passed).toBe(10);
    expect(run.failed).toBe(0);
    expect(run.timedOut).toBe(0);
    expect(run.results.every((r) => r.status === "match")).toBe(true);

    const evidence = await service.evidence({ sessionId });
    expect(evidence.status).toBe("ok");
    expect((evidence.data as { total: number }).total).toBeGreaterThanOrEqual(10);

    const report = await service.report({ sessionId });
    expect(report.status).toBe("ok");
    const claims = (report.data as { claims: LifecycleClaim[] }).claims;
    const behaviorClaim = claims.find((c) => c.statement.includes("arith-plan"));
    expect(behaviorClaim).toBeDefined();
    expect(behaviorClaim!.state).toBe("verified");
    const detectionClaim = claims.find((c) => c.statement.includes("Classifier outcome"));
    expect(detectionClaim!.state).toBe("observed");
  }, 120_000);

  it("flags a behavioral mutant through the independent oracle and contradicts the matching claim", async () => {
    const service = labService();
    const target = generatedPath("development/dev-arith-mutant.js");

    const opened = await service.open({ scopeId: "synthetic-lab", target });
    expect(opened.status).toBe("ok");
    const sessionId = (opened.data as { sessionId: string }).sessionId;

    const tested = await service.test({ sessionId, planId: "arith-plan" });
    expect(tested.status).toBe("ok");
    const run = (tested.data as { run: { passed: number; failed: number; timedOut: number } }).run;
    expect(run.failed).toBeGreaterThanOrEqual(1);
    expect(run.passed + run.failed + run.timedOut).toBe(10);

    const report = await service.report({ sessionId });
    expect(report.status).toBe("ok");
    const claims = (report.data as { claims: LifecycleClaim[] }).claims;
    const behaviorClaim = claims.find((c) => c.statement.includes("arith-plan"));
    expect(behaviorClaim!.state).toBe("contradicted");
    expect(behaviorClaim!.counterEvidenceIds.length).toBeGreaterThanOrEqual(1);
  }, 120_000);

  it("terminates a runaway fixture and stops the remaining assertions", async () => {
    const service = labService();
    const target = generatedPath("development/dev-loop.js");
    const opened = await service.open({ scopeId: "synthetic-lab", target });
    expect(opened.status).toBe("ok");
    const sessionId = (opened.data as { sessionId: string }).sessionId;

    const tested = await service.test({ sessionId, planId: "timeout-plan" });
    expect(tested.status).toBe("ok");
    const run = (tested.data as { run: { timedOut: number; durationMs: number; results: { status: string }[] } }).run;
    expect(run.timedOut).toBe(1);
    expect(run.durationMs).toBeGreaterThan(0);
  }, 120_000);

  it("refuses execution when the sandbox is disabled", async () => {
    const lab = await makeTempLab({ sandboxEnabled: false });
    try {
      const target = await copyGenerated("development/dev-arith-protected.js", lab, "arith-protected.js");
      const opened = await lab.service.open({ scopeId: "synthetic-temp", target });
      expect(opened.status).toBe("ok");
      const sessionId = (opened.data as { sessionId: string }).sessionId;
      const refused = await lab.service.test({ sessionId, planId: "arith-plan" });
      expect(refused.status).toBe("refused");
      expect(refused.errorCode).toBe("SANDBOX_UNAVAILABLE");
    } finally {
      await lab.cleanup();
    }
  });

  it("refuses work when target bytes change after admission", async () => {
    const lab = await makeTempLab();
    try {
      const target = await copyGenerated("development/dev-arith-protected.js", lab, "arith-protected.js");
      const opened = await lab.service.open({ scopeId: "synthetic-temp", target });
      expect(opened.status).toBe("ok");
      const sessionId = (opened.data as { sessionId: string }).sessionId;
      await fsp.appendFile(target, "\n// drift\n", "utf8");
      const changed = await lab.service.detect({ sessionId });
      expect(changed.status).toBe("refused");
      expect(changed.errorCode).toBe("TARGET_CHANGED");
    } finally {
      await lab.cleanup();
    }
  });

  it("refuses test plans that are not registered against the target", async () => {
    const service = labService();
    const opened = await service.open({ scopeId: "synthetic-lab", target: generatedPath("development/dev-arith-protected.js") });
    const sessionId = (opened.data as { sessionId: string }).sessionId;
    const wrongPlan = await service.test({ sessionId, planId: "strings-plan" });
    expect(wrongPlan.status).toBe("refused");
    expect(wrongPlan.errorCode).toBe("TEST_NOT_APPROVED");
    const unknownPlan = await service.test({ sessionId, planId: "no-such-plan" });
    expect(unknownPlan.status).toBe("refused");
    expect(unknownPlan.errorCode).toBe("TEST_NOT_APPROVED");
  });
});
