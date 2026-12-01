import { describe, expect, it } from "vitest";
import { promises as fsp } from "node:fs";
import { computeDetection } from "../../dist/core/detector.js";
import { scanJavaScript, type JsInventory } from "../../dist/adapters/javascript.js";
import { demoPath, readManifestEntries } from "../fixture-utils.js";

describe("A03 detection controls across both splits", () => {
  it("classifies every manifest fixture according to its frozen label class", async () => {
    const entries = await readManifestEntries();
    const jsEntries = entries.filter((e) => e.format === "javascript" && e.expectedDetection !== "unknown");
    expect(jsEntries.length).toBeGreaterThanOrEqual(20);
    for (const entry of jsEntries) {
      const source = await fsp.readFile(demoPath(entry.path), "utf8");
      const adapter = scanJavaScript(source);
      const inventory = adapter.inventory as JsInventory;
      const computation = computeDetection(inventory, { trustedManifest: false });
      expect(computation.classification, `${entry.fixtureId} (${entry.label})`).toBe(entry.expectedDetection);
    }
  });

  it("never confirms from a lone diagnostic comment", async () => {
    const entries = await readManifestEntries();
    const decoys = entries.filter((e) => e.label === "decoy-diagnostic" && e.format === "javascript");
    expect(decoys.length).toBeGreaterThanOrEqual(2);
    for (const entry of decoys) {
      const source = await fsp.readFile(demoPath(entry.path), "utf8");
      const computation = computeDetection(scanJavaScript(source).inventory as JsInventory, { trustedManifest: false });
      expect(computation.classification, entry.fixtureId).toBe("unknown");
      expect(computation.structuralFamilyCount).toBe(0);
    }
  });

  it("reserves confirmed for trusted fixture provenance", async () => {
    const entries = await readManifestEntries();
    const protectedEntries = entries.filter((e) => e.label === "protected-synthetic" && e.format === "javascript");
    expect(protectedEntries.length).toBeGreaterThanOrEqual(4);
    for (const entry of protectedEntries) {
      const source = await fsp.readFile(demoPath(entry.path), "utf8");
      const inventory = scanJavaScript(source).inventory as JsInventory;
      const plain = computeDetection(inventory, { trustedManifest: false });
      const trusted = computeDetection(inventory, { trustedManifest: true });
      expect(plain.classification, entry.fixtureId).toBe("suspected");
      expect(trusted.classification, entry.fixtureId).toBe("confirmed");
    }
  });
});
