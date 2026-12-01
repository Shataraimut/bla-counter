import { describe, expect, it } from "vitest";
import { EvidenceLedger, type EvidenceInput } from "../../dist/core/evidence.js";
import { validateClaimAgainstEvidence } from "../../dist/core/claims.js";
import { BlcError } from "../../dist/core/errors.js";

const TARGET = "a".repeat(64);

function ledgerWith(entries: EvidenceInput[]): EvidenceLedger {
  const ledger = new EvidenceLedger();
  for (const entry of entries) ledger.add(entry);
  return ledger;
}

function oracleInput(status: string): EvidenceInput {
  return {
    targetSha256: TARGET,
    kind: "fixture-oracle",
    locator: `assertion:${status}`,
    method: "fixture-worker-oracle",
    toolVersion: "0.1.0",
    summary: `assertion ${status}`,
    trustClass: "independent-oracle",
    detail: { status },
  };
}

function declarationInput(): EvidenceInput {
  return {
    targetSha256: TARGET,
    kind: "declared-metadata",
    locator: "comments",
    method: "instruction-pattern-scan",
    toolVersion: "0.1.0",
    summary: "artifact claims it is verified clean",
    trustClass: "untrusted-artifact",
  };
}

describe("claim validation by evidence kind", () => {
  it("verifies only when an independent oracle matches and no declaration conflicts", () => {
    const ledger = ledgerWith([oracleInput("match")]);
    const { claim } = validateClaimAgainstEvidence("s-1", "behavior preserved", ledger.allIds(), ledger.list());
    expect(claim.state).toBe("verified");
    expect(claim.assumptions.length).toBeGreaterThan(0);
  });

  it("contradicts a claim when a declaration rides along with oracle evidence", () => {
    const ledger = ledgerWith([oracleInput("match"), declarationInput()]);
    const { claim } = validateClaimAgainstEvidence("s-1", "behavior preserved", ledger.allIds(), ledger.list());
    expect(claim.state).toBe("contradicted");
    expect(claim.counterEvidenceIds.length).toBe(1);
  });

  it("never verifies from a declaration alone", () => {
    const ledger = ledgerWith([declarationInput()]);
    const { claim } = validateClaimAgainstEvidence("s-1", "artifact says it is clean", ledger.allIds(), ledger.list());
    expect(claim.state).toBe("observed");
  });

  it("contradicts when the oracle reports a mismatch", () => {
    const ledger = ledgerWith([oracleInput("mismatch")]);
    const { claim } = validateClaimAgainstEvidence("s-1", "behavior preserved", ledger.allIds(), ledger.list());
    expect(claim.state).toBe("contradicted");
    expect(claim.counterEvidenceIds.length).toBe(1);
  });

  it("rejects forged, unknown or cross-session evidence ids", () => {
    const ledger = ledgerWith([oracleInput("match")]);
    expect(() =>
      validateClaimAgainstEvidence("s-1", "forged", ["ev-00000000000000000000000000000000"], ledger.list()),
    ).toThrowError(BlcError);
    expect(() => validateClaimAgainstEvidence("s-1", "empty", [], [])).toThrowError(BlcError);
  });

  it("returns unknown when the referenced evidence cannot support any state", () => {
    const ledger = ledgerWith([
      {
        targetSha256: TARGET,
        kind: "trusted-manifest",
        locator: "lab",
        method: "provenance",
        toolVersion: "0.1.0",
        summary: "provenance only",
        trustClass: "host-pinned",
      },
    ]);
    const { claim } = validateClaimAgainstEvidence("s-1", "no usable kind", ledger.allIds(), ledger.list());
    expect(claim.state).toBe("unknown");
  });
});
