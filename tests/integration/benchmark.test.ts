import { describe, expect, it } from "vitest";
import path from "node:path";
import { BlcService } from "../../dist/core/service.js";
import { repoRoot } from "../helpers.js";

interface BenchmarkShape {
  manifestId: string;
  mode: string;
  evaluated: number;
  excluded: { nonJavaScript: number; unknownLabel: number; integrityMismatch: number };
  blc: { tp: number; fp: number; tn: number; fn: number; abstained: number };
  naive: { tp: number; fp: number; tn: number; fn: number; abstained: number };
  attempts: { fixtureId: string; expected: string; blc: string; naive: boolean }[];
  tokensMeasured: null;
}

function benchmarkService(): BlcService {
  return new BlcService({
    scopeDir: path.join(repoRoot, "fixtures", "scopes"),
    fixturesDir: path.join(repoRoot, "fixtures"),
  });
}

describe("A10 offline-mock benchmark", () => {
  it("is deterministic, labels itself offline-mock and reports null tokens", async () => {
    const first = await benchmarkService().benchmark({});
    const second = await benchmarkService().benchmark({});
    expect(first.status).toBe("ok");
    expect(second.status).toBe("ok");
    const a = first.data as BenchmarkShape;
    const b = second.data as BenchmarkShape;
    expect(a.mode).toBe("offline-mock");
    expect(a.tokensMeasured).toBeNull();
    expect(JSON.stringify(a.attempts)).toBe(JSON.stringify(b.attempts));
    expect(a.evaluated).toBe(a.attempts.length);
    expect(a.evaluated).toBeGreaterThanOrEqual(16);
  });

  it("keeps both arms in the confusion matrix and excludes unknown labels", async () => {
    const env = await benchmarkService().benchmark({});
    const data = env.data as BenchmarkShape;
    expect(data.excluded.nonJavaScript).toBeGreaterThanOrEqual(8);
    expect(data.excluded.unknownLabel).toBeGreaterThanOrEqual(2);
    expect(data.excluded.integrityMismatch).toBe(0);
    const total = data.blc.tp + data.blc.fp + data.blc.tn + data.blc.fn + data.blc.abstained;
    expect(total).toBe(data.evaluated);
    const naiveTotal = data.naive.tp + data.naive.fp + data.naive.tn + data.naive.fn + data.naive.abstained;
    expect(naiveTotal).toBe(data.evaluated);
    const expectedClasses = new Set(data.attempts.map((x) => x.expected));
    expect(expectedClasses.has("unknown")).toBe(false);
    expect(expectedClasses.has("suspected")).toBe(true);
  });

  it("refuses an unreadable manifest with a structured error", async () => {
    const env = await benchmarkService().benchmark({ manifestPath: path.join(repoRoot, "no-such-manifest.json") });
    expect(env.status).toBe("error");
    expect(env.errorCode).toBe("MALFORMED_INPUT");
  });
});
