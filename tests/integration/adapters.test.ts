import { describe, expect, it } from "vitest";
import path from "node:path";
import { BlcService } from "../../dist/core/service.js";
import { makeTempLab, generatedPath, repoRoot } from "../helpers.js";

function labService(): BlcService {
  return new BlcService({
    scopeDir: path.join(repoRoot, "fixtures", "scopes"),
    fixturesDir: path.join(repoRoot, "fixtures"),
  });
}

interface InspectShape {
  format: string;
  operationIds: string[];
  observations: { kind: string; method: string }[];
  unsupported: boolean;
  limitations: string[];
}

describe("A12 adapters on valid and malformed fixtures", () => {
  it("inventories python, wasm, asar and sqlite fixtures with explicit capabilities", async () => {
    const cases: { file: string; format: string; method: string }[] = [
      { file: "development/dev-toy.py", format: "python", method: "python-line-inventory" },
      { file: "development/dev-toy.wasm", format: "wasm", method: "wasm-sections" },
      { file: "development/dev-toy.asar", format: "asar", method: "asar-header" },
      { file: "development/dev-toy.sqlite", format: "sqlite", method: "sqlite-master-readonly" },
    ];
    for (const testCase of cases) {
      const service = labService();
      const opened = await service.open({ scopeId: "synthetic-lab", target: generatedPath(testCase.file) });
      expect(opened.status, testCase.file).toBe("ok");
      expect((opened.data as { format: string }).format, testCase.file).toBe(testCase.format);
      const sessionId = (opened.data as { sessionId: string }).sessionId;
      const inspected = await service.inspect({ sessionId });
      expect(inspected.status, testCase.file).toBe("ok");
      const data = inspected.data as InspectShape;
      expect(data.unsupported).toBe(false);
      expect(data.operationIds.length).toBeGreaterThanOrEqual(1);
      expect(
        data.observations.some((o) => o.method === testCase.method || o.kind === "parser-observation"),
        `${testCase.file} observations: ${JSON.stringify(data.observations)}`,
      ).toBe(true);
    }
  });

  it("returns structured parse-failure observations for a malformed JavaScript file", async () => {
    const service = labService();
    const opened = await service.open({ scopeId: "synthetic-lab", target: generatedPath("development/dev-malformed.js") });
    expect(opened.status).toBe("ok");
    const sessionId = (opened.data as { sessionId: string }).sessionId;
    const inspected = await service.inspect({ sessionId });
    expect(inspected.status).toBe("ok");
    const evidence = await service.evidence({ sessionId });
    const items = (evidence.data as { items: { kind: string; detail?: Record<string, unknown> }[] }).items;
    const parseObservation = items.find((i) => i.detail?.parseFailed === true || (i.detail as { errors?: unknown[] })?.errors);
    expect(parseObservation ?? items.find((i) => i.kind === "parser-observation")).toBeDefined();
  });

  it("fails soft on malformed wasm, asar and sqlite payloads", async () => {
    const lab = await makeTempLab();
    try {
      const garbage = Buffer.from("this is not a real container format at all");
      await lab.write("targets/bad.wasm", garbage);
      await lab.write("targets/bad.asar", garbage);
      await lab.write("targets/bad.sqlite", garbage);
      for (const file of ["bad.wasm", "bad.asar", "bad.sqlite"]) {
        const opened = await lab.service.open({ scopeId: "synthetic-temp", target: path.join(lab.root, "targets", file) });
        expect(opened.status, file).toBe("ok");
        const sessionId = (opened.data as { sessionId: string }).sessionId;
        const inspected = await lab.service.inspect({ sessionId });
        expect(["ok", "error"], file).toContain(inspected.status);
        if (inspected.status === "ok") {
          const data = inspected.data as InspectShape;
          const flagged = data.observations.some((o) => o.kind === "parser-observation") || data.observations.length === 0;
          expect(flagged, file).toBe(true);
        } else {
          expect(inspected.errorCode, file).toBeDefined();
        }
      }
    } finally {
      await lab.cleanup();
    }
  });

  it("reports unsupported capabilities for detect-only formats without pretending success", async () => {
    const lab = await makeTempLab();
    try {
      await lab.write("targets/tiny.safetensors", Buffer.from([0, 0, 0, 0, 0, 0, 0, 0]));
      const opened = await lab.service.open({ scopeId: "synthetic-temp", target: path.join(lab.root, "targets", "tiny.safetensors") });
      expect(opened.status).toBe("ok");
      const openData = opened.data as { format: string; capability: { status: string; operations: string[] } };
      expect(openData.format).toBe("safetensors");
      expect(openData.capability.operations).toEqual([]);
      const sessionId = (opened.data as { sessionId: string }).sessionId;
      const inspected = await lab.service.inspect({ sessionId });
      expect(inspected.status).toBe("partial");
      const data = inspected.data as InspectShape;
      expect(data.unsupported).toBe(true);
      expect(data.observations).toEqual([]);
    } finally {
      await lab.cleanup();
    }
  });
});
