import { describe, expect, it } from "vitest";
import { promises as fsp } from "node:fs";
import path from "node:path";
import { BlcService } from "../../dist/core/service.js";
import { repoRoot } from "../helpers.js";

interface RealEntry {
  fixtureId: string;
  family: string;
  path: string;
  sha256: string;
  planId: string;
}

interface BlindAttempt {
  fixtureId: string;
  label: string;
  expected: string;
  blc: string;
  naive: boolean;
}

function service(): BlcService {
  return new BlcService({
    scopeDir: path.join(repoRoot, "fixtures", "scopes"),
    fixturesDir: path.join(repoRoot, "fixtures"),
  });
}

async function realEntries(): Promise<RealEntry[]> {
  const raw = await fsp.readFile(path.join(repoRoot, "fixtures", "manifests", "bla-real.json"), "utf8");
  const manifest = JSON.parse(raw) as { entries: RealEntry[] };
  return manifest.entries;
}

async function assertionCount(planId: string): Promise<number> {
  const raw = await fsp.readFile(path.join(repoRoot, "fixtures", "plans", "plans.json"), "utf8");
  const plans = JSON.parse(raw) as { plans: { planId: string; assertions: unknown[] }[] };
  const plan = plans.plans.find((p) => p.planId === planId);
  if (!plan) throw new Error(`plan ${planId} missing from plans registry`);
  return plan.assertions.length;
}

describe("A13 real upstream BLA artifacts (bla-agents 3.7.0, stage-1 protect)", () => {
  it("confirms all 12 real artifacts by trusted provenance", async () => {
    const entries = await realEntries();
    expect(entries).toHaveLength(12);
    const svc = service();
    for (const entry of entries) {
      const target = path.join(repoRoot, "fixtures", entry.path);
      const opened = await svc.open({ scopeId: "synthetic-lab", target });
      expect(opened.status, entry.fixtureId).toBe("ok");
      const sessionId = (opened.data as { sessionId: string }).sessionId;
      const detected = await svc.detect({ sessionId });
      expect(detected.status, entry.fixtureId).toBe("ok");
      const data = detected.data as { classification: string; provenance: string };
      expect(data.classification, entry.fixtureId).toBe("confirmed");
      expect(data.provenance, entry.fixtureId).toBe("trusted-manifest");
    }
  }, 120_000);

  it("passes the registered oracle plan on every real artifact", async () => {
    const entries = await realEntries();
    const svc = service();
    for (const entry of entries) {
      const target = path.join(repoRoot, "fixtures", entry.path);
      const opened = await svc.open({ scopeId: "synthetic-lab", target });
      expect(opened.status, entry.fixtureId).toBe("ok");
      const sessionId = (opened.data as { sessionId: string }).sessionId;
      const tested = await svc.test({ sessionId, planId: entry.planId });
      expect(tested.status, entry.fixtureId).toBe("ok");
      const run = (tested.data as { run: { passed: number; failed: number; timedOut: number; results: { status: string }[] } }).run;
      const expected = await assertionCount(entry.planId);
      expect(run.passed, entry.fixtureId).toBe(expected);
      expect(run.failed, entry.fixtureId).toBe(0);
      expect(run.timedOut, entry.fixtureId).toBe(0);
      expect(run.results.every((r) => r.status === "match"), entry.fixtureId).toBe(true);
    }
  }, 300_000);

  it("blind structural pass never confirms without manifest provenance", async () => {
    const svc = service();
    const env = await svc.benchmark({ manifestPath: path.join(repoRoot, "fixtures", "manifests", "bla-real.json") });
    expect(env.status).toBe("ok");
    const data = env.data as { evaluated: number; attempts: BlindAttempt[]; blc: { tp: number; fp: number; fn: number; abstained: number } };
    expect(data.evaluated).toBe(12);
    expect(data.attempts).toHaveLength(12);
    for (const attempt of data.attempts) {
      expect(attempt.blc, attempt.fixtureId).not.toBe("confirmed");
      expect(attempt.blc, attempt.fixtureId).not.toBe("suspected");
    }
    expect(data.blc.tp).toBe(0);
    expect(data.blc.fn).toBe(12);
  }, 60_000);
});
