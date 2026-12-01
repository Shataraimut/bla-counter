import { describe, expect, it } from "vitest";
import { promises as fsp } from "node:fs";
import path from "node:path";
import {
  admitTarget,
  loadScopeRegistry,
  verifyTargetUnchanged,
} from "../../dist/core/admission.js";
import { makeTempLab, copyGenerated, generatedPath, repoRoot } from "../helpers.js";
import { BlcError } from "../../dist/core/errors.js";

function isBlc(err: unknown, code: string): boolean {
  return err instanceof BlcError && err.code === code;
}

describe("scope admission", () => {
  it("loads the committed synthetic lab scope", async () => {
    const registry = await loadScopeRegistry(path.join(repoRoot, "fixtures", "scopes"));
    const lab = registry.get("synthetic-lab");
    expect(lab).toBeDefined();
    expect(lab!.scope.networkAllowed).toBe(false);
  });

  it("admits an in-scope target and pins its hash", async () => {
    const lab = await makeTempLab();
    try {
      const target = await copyGenerated("development/dev-arith-clean.js", lab, "arith-clean.js");
      const admitted = await lab.service.open({ scopeId: "synthetic-temp", target });
      expect(admitted.status).toBe("ok");
      expect(admitted.data!.target.sha256).toMatch(/^[0-9a-f]{64}$/);
    } finally {
      await lab.cleanup();
    }
  });

  it("refuses an absolute path outside the approved root", async () => {
    const lab = await makeTempLab();
    try {
      const outside = path.join(repoRoot, "AGENTS.md");
      const env = await lab.service.open({ scopeId: "synthetic-temp", target: outside });
      expect(env.status).toBe("refused");
      expect(env.errorCode).toBe("OUT_OF_SCOPE");
    } finally {
      await lab.cleanup();
    }
  });

  it("refuses traversal that escapes the root", async () => {
    const lab = await makeTempLab();
    try {
      const env = await lab.service.open({ scopeId: "synthetic-temp", target: path.join(lab.root, "..", "..", "AGENTS.md") });
      expect(env.status).toBe("refused");
      expect(env.errorCode).toBe("OUT_OF_SCOPE");
    } finally {
      await lab.cleanup();
    }
  });

  it("refuses disabled and placeholder scopes", async () => {
    const lab = await makeTempLab();
    try {
      const scopeFile = path.join(lab.scopeDir, "temp.json");
      const scope = JSON.parse(await fsp.readFile(scopeFile, "utf8")) as Record<string, unknown>;
      scope.enabled = false;
      await fsp.writeFile(scopeFile, JSON.stringify(scope), "utf8");
      const disabled = await lab.service.open({ scopeId: "synthetic-temp", target: generatedPath("development/dev-arith-clean.js") });
      expect(disabled.status).toBe("refused");

      scope.enabled = true;
      scope.authorizationReference = "REPLACE_WITH_OWNER_APPROVED_SCOPE";
      await fsp.writeFile(scopeFile, JSON.stringify(scope), "utf8");
      const placeholder = await lab.service.open({ scopeId: "synthetic-temp", target: generatedPath("development/dev-arith-clean.js") });
      expect(placeholder.status).toBe("refused");
    } finally {
      await lab.cleanup();
    }
  });

  it("enforces the target allowlist when one is present", async () => {
    const lab = await makeTempLab();
    try {
      const allowed = await lab.write("targets/allowed.js", "module.exports = { ok: true };\n");
      await lab.write("targets/other.js", "module.exports = { ok: false };\n");
      const scopeFile = path.join(lab.scopeDir, "temp.json");
      const scope = JSON.parse(await fsp.readFile(scopeFile, "utf8")) as Record<string, unknown>;
      scope.targets = ["targets/allowed.js"];
      await fsp.writeFile(scopeFile, JSON.stringify(scope), "utf8");

      const ok = await lab.service.open({ scopeId: "synthetic-temp", target: allowed });
      expect(ok.status).toBe("ok");
      const refused = await lab.service.open({ scopeId: "synthetic-temp", target: path.join(lab.root, "targets", "other.js") });
      expect(refused.status).toBe("refused");
      expect(refused.errorCode).toBe("OUT_OF_SCOPE");
    } finally {
      await lab.cleanup();
    }
  });

  it("detects target bytes changing after admission", async () => {
    const lab = await makeTempLab();
    try {
      const target = await lab.write("targets/mutating.js", "module.exports = { v: 1 };\n");
      const registry = await loadScopeRegistry(lab.scopeDir);
      const loaded = registry.get("synthetic-temp")!;
      const admitted = await admitTarget(loaded, target, { maxTargetBytes: 1024, charge: () => {} });
      await fsp.writeFile(target, "module.exports = { v: 2 };\n", "utf8");
      try {
        await verifyTargetUnchanged(admitted, () => {});
        expect.unreachable("changed target must be detected");
      } catch (err) {
        expect(isBlc(err, "TARGET_CHANGED")).toBe(true);
      }
    } finally {
      await lab.cleanup();
    }
  });
});
