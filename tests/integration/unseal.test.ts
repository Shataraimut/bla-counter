import { describe, expect, it } from "vitest";
import { promises as fsp } from "node:fs";
import path from "node:path";
import { BlcService } from "../../dist/core/service.js";
import { repoRoot, makeTempLab } from "../helpers.js";

interface UnsealDataView {
  containers: { kind: string }[];
  files: { kind: string; scheme: string | null; digestMatched: boolean }[];
  digests: { declared: number; confirmed: number };
  loaderEval: { status: string; calls: number; keysCaptured: number } | null;
  derived: { sessionId: string; fixtureId: string; planId: string; mainPath: string; sha256: string } | null;
}

const CASES = [
  { fixtureId: "dev-arith-sealed", planId: "arith-plan", scheme: "aes-256-gcm", container: "asar", loaderEval: false },
  { fixtureId: "dev-strings-sealed", planId: "strings-plan", scheme: "aes-256-cbc", container: "zip", loaderEval: false },
  { fixtureId: "dev-state-sealed", planId: "state-plan", scheme: "xor", container: "raw", loaderEval: false },
  { fixtureId: "dev-arith-runtime-sealed", planId: "arith-plan", scheme: "loader-eval:aes-256-gcm", container: "asar", loaderEval: true },
];

function service(): BlcService {
  return new BlcService({
    scopeDir: path.join(repoRoot, "fixtures", "scopes"),
    fixturesDir: path.join(repoRoot, "fixtures"),
    unsealedDir: path.join(repoRoot, "out", "unsealed"),
    recoveryDir: path.join(repoRoot, "out", "recovery"),
  });
}

async function manifestPathOf(fixtureId: string): Promise<string> {
  const raw = await fsp.readFile(path.join(repoRoot, "fixtures", "manifests", "lab.json"), "utf8");
  const manifest = JSON.parse(raw) as { entries: { fixtureId: string; path: string }[] };
  const entry = manifest.entries.find((e) => e.fixtureId === fixtureId);
  if (!entry) throw new Error(`fixture ${fixtureId} missing from the lab manifest`);
  return path.join(repoRoot, "fixtures", entry.path);
}

describe("A15 sealed container to source chain", () => {
  it("unseals, oracle-tests and counterfactually reduces every sealed fixture", async () => {
    const svc = service();
    for (const testCase of CASES) {
      const target = await manifestPathOf(testCase.fixtureId);
      const before = await fsp.readFile(target);
      const opened = await svc.open({ scopeId: "synthetic-lab", target });
      expect(opened.status, testCase.fixtureId).toBe("ok");
      const sessionId = (opened.data as { sessionId: string }).sessionId;

      const unsealed = await svc.unseal({ sessionId, planId: testCase.planId });
      expect(unsealed.status, testCase.fixtureId).toBe("ok");
      const data = unsealed.data as UnsealDataView;
      expect(data.derived, testCase.fixtureId).not.toBeNull();
      expect(data.containers.map((c) => c.kind), testCase.fixtureId).toContain(testCase.container);
      const decrypted = data.files.find((f) => f.kind === "plaintext-js" && f.scheme !== null);
      expect(decrypted?.scheme, testCase.fixtureId).toBe(testCase.scheme);
      expect(decrypted?.digestMatched, testCase.fixtureId).toBe(true);
      expect(data.digests.confirmed, testCase.fixtureId).toBeGreaterThanOrEqual(1);
      if (testCase.loaderEval) {
        expect(data.loaderEval, testCase.fixtureId).not.toBeNull();
        expect(data.loaderEval!.status, testCase.fixtureId).toBe("ok");
        expect(data.loaderEval!.keysCaptured, testCase.fixtureId).toBeGreaterThanOrEqual(1);
      } else {
        expect(data.loaderEval, testCase.fixtureId).toBeNull();
      }

      const derivedSessionId = data.derived!.sessionId;
      const tested = await svc.test({ sessionId: derivedSessionId, planId: testCase.planId });
      expect(tested.status, testCase.fixtureId).toBe("ok");
      const run = (tested.data as { run: { passed: number; failed: number; timedOut: number; results: { status: string }[] } }).run;
      expect(run.failed, testCase.fixtureId).toBe(0);
      expect(run.timedOut, testCase.fixtureId).toBe(0);
      expect(run.results.every((r) => r.status === "match"), testCase.fixtureId).toBe(true);

      const recovered = await svc.recover({ sessionId: derivedSessionId, planId: testCase.planId });
      expect(recovered.status, testCase.fixtureId).toBe("ok");
      const rec = recovered.data as {
        recoveredPath: string;
        originalBytes: number;
        recoveredBytes: number;
        verification: { total: number; passed: number; failed: number; timedOut: number };
      };
      expect(rec.verification.failed, testCase.fixtureId).toBe(0);
      expect(rec.verification.timedOut, testCase.fixtureId).toBe(0);
      expect(rec.verification.passed, testCase.fixtureId).toBe(rec.verification.total);
      expect(rec.recoveredBytes, testCase.fixtureId).toBeLessThan(rec.originalBytes);
      const slice = await fsp.readFile(rec.recoveredPath, "utf8");
      expect(slice, testCase.fixtureId).toContain("module.exports");

      const after = await fsp.readFile(target);
      expect(after.equals(before), testCase.fixtureId).toBe(true);
    }
  }, 300_000);

  it("refuses a tampered sealed container without registering a derived fixture", async () => {
    const lab = await makeTempLab();
    try {
      const original = await fsp.readFile(await manifestPathOf("dev-arith-sealed"));
      const tampered = Buffer.from(original);
      tampered[tampered.length - 5] = tampered[tampered.length - 5]! ^ 0xff;
      const target = await lab.write(path.join("targets", "tampered-sealed.bin"), tampered);
      const opened = await lab.service.open({ scopeId: "synthetic-temp", target });
      expect(opened.status).toBe("ok");
      const unsealed = await lab.service.unseal({
        sessionId: (opened.data as { sessionId: string }).sessionId,
        planId: "arith-plan",
      });
      expect(unsealed.status).toBe("error");
      expect(unsealed.errorCode).toBe("UNSUPPORTED_FORMAT");
      expect(unsealed.data).toBeNull();
    } finally {
      await lab.cleanup();
    }
  }, 120_000);
});
