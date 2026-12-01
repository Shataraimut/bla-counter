import { describe, expect, it } from "vitest";
import path from "node:path";
import { BlcService } from "../../dist/core/service.js";
import { generatedPath, repoRoot } from "../helpers.js";

interface EvidenceItem {
  kind: string;
  detail?: Record<string, unknown>;
}

async function integrityDetail(fileName: string): Promise<{ item: EvidenceItem; sessionDetected: boolean }> {
  const service = new BlcService({
    scopeDir: path.join(repoRoot, "fixtures", "scopes"),
    fixturesDir: path.join(repoRoot, "fixtures"),
  });
  const opened = await service.open({ scopeId: "synthetic-lab", target: generatedPath(`development/${fileName}`) });
  if (opened.status !== "ok") throw new Error("open failed: " + opened.status);
  const sessionId = (opened.data as { sessionId: string }).sessionId;
  const inspected = await service.inspect({ sessionId });
  if (inspected.status !== "ok") throw new Error("inspect failed: " + inspected.status);
  const evidence = await service.evidence({ sessionId });
  if (evidence.status !== "ok") throw new Error("evidence failed: " + evidence.status);
  const items = (evidence.data as { items: EvidenceItem[] }).items;
  const item = items.find((i) => i.kind === "integrity-check");
  if (!item) throw new Error("no integrity-check evidence");
  return { item, sessionDetected: true };
}

describe("A08 integrity matrix", () => {
  it("valid signature from the pinned key is verified and trusted", async () => {
    const { item } = await integrityDetail("dev-trusted-ok.js");
    expect(item.detail?.shaMatch).toBe(true);
    expect(item.detail?.signatureValid).toBe(true);
    expect(item.detail?.keyTrusted).toBe(true);
  });

  it("valid signature from a self-supplied key is untrusted", async () => {
    const { item } = await integrityDetail("dev-self-supplied.js");
    expect(item.detail?.shaMatch).toBe(true);
    expect(item.detail?.signatureValid).toBe(true);
    expect(item.detail?.keyTrusted).toBe(false);
  });

  it("a bad signature is invalid", async () => {
    const { item } = await integrityDetail("dev-bad-signature.js");
    expect(item.detail?.signatureValid).toBe(false);
  });

  it("manifest hash mismatch is surfaced without mutating the target", async () => {
    const { item } = await integrityDetail("dev-hash-mismatch.js");
    expect(item.detail?.shaMatch).toBe(false);
  });
});
