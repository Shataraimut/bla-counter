import { sha256Hex } from "./admission.js";
import { BlcError } from "./errors.js";
import type { ClaimRecord, ClaimState, EvidenceRecord } from "./schemas.js";

export interface ClaimEvidenceSummary {
  state: ClaimState;
  counterEvidenceIds: string[];
  assumptions: string[];
  limitations: string[];
}

/**
 * Deterministic evidence-kind validation. Statement text is treated as a label,
 * never parsed for semantics: verification status derives only from evidence kinds
 * and oracle outcomes, so a "verified" label cannot be manufactured from text.
 */
export function validateClaimAgainstEvidence(
  sessionId: string,
  statement: string,
  evidenceIds: string[],
  records: EvidenceRecord[],
): { claim: ClaimRecord; summary: ClaimEvidenceSummary } {
  const trimmed = statement.trim();
  if (trimmed.length === 0 || trimmed.length > 512) {
    throw new BlcError("MALFORMED_INPUT", "claim statement must be 1..512 characters");
  }
  if (evidenceIds.length === 0 || evidenceIds.length > 64) {
    throw new BlcError("MALFORMED_INPUT", "evidenceIds must reference 1..64 records");
  }
  const unique = [...new Set(evidenceIds)];
  const resolved: EvidenceRecord[] = [];
  const missing: string[] = [];
  for (const id of unique) {
    const record = records.find((r) => r.id === id);
    if (record) resolved.push(record);
    else missing.push(id);
  }
  if (missing.length > 0) {
    throw new BlcError("MALFORMED_INPUT", "evidence id is unknown, forged, or from another session", {
      unknownIds: missing.slice(0, 8),
    });
  }

  const oracleRecords = resolved.filter((r) => r.kind === "fixture-oracle");
  const oracleMismatch = oracleRecords.filter((r) => {
    const status = (r.detail as Record<string, unknown> | undefined)?.status;
    return status === "mismatch" || status === "timeout" || status === "error";
  });
  const oracleMatch = oracleRecords.filter((r) => {
    const status = (r.detail as Record<string, unknown> | undefined)?.status;
    return status === "match";
  });
  const declarations = resolved.filter((r) => r.kind === "declared-metadata");
  const observations = resolved.filter(
    (r) => r.kind === "parser-observation" || r.kind === "byte-observation" || r.kind === "runtime-observation",
  );
  const semanticProofs = resolved.filter((r) => r.kind === "semantic-proof");
  const proofHolds = semanticProofs.filter((r) => (r.detail as Record<string, unknown> | undefined)?.holds === true);

  const assumptions: string[] = [];
  const limitations: string[] = [];
  let state: ClaimState;
  let counterEvidenceIds: string[] = [];

  if (oracleMismatch.length > 0) {
    state = "contradicted";
    counterEvidenceIds = oracleMismatch.map((r) => r.id);
    limitations.push("Fixture-oracle evidence contradicts the claim; both sides are retained in the ledger.");
  } else if (oracleMatch.length > 0 && declarations.length === 0) {
    state = "verified";
    assumptions.push("Equivalence holds only for the registered assertions and the recorded environment.");
    assumptions.push("Oracle semantics: 32-bit wrapping integer operations where the plan specifies them.");
  } else if (oracleMatch.length > 0 && declarations.length > 0) {
    state = "contradicted";
    counterEvidenceIds = declarations.map((r) => r.id);
    limitations.push("A declaration conflicts with independent oracle evidence; declarations never override measurements.");
  } else if (proofHolds.length > 0 && proofHolds.length === semanticProofs.length && semanticProofs.length > 0) {
    state = "verified";
    assumptions.push("Proof is bounded to the enumerated domain recorded in the semantic-proof evidence.");
  } else if (declarations.length > 0) {
    state = "observed";
    limitations.push("A declaration establishes presence of text, not behavior; behavior requires an independent oracle.");
  } else if (observations.length > 0) {
    state = "observed";
    limitations.push("Observation scope is limited to the recorded locator and method.");
  } else {
    state = "unknown";
    limitations.push("No evidence kind in the referenced set can support or refute this claim.");
  }

  const id = "cl-" + sha256Hex(sessionId + "|" + trimmed + "|" + unique.sort().join(",")).slice(0, 16);
  const claim: ClaimRecord = {
    schemaVersion: "1.0",
    id,
    statement: trimmed,
    state,
    evidenceIds: unique,
    counterEvidenceIds,
    assumptions,
    limitations,
  };
  return { claim, summary: { state, counterEvidenceIds, assumptions, limitations } };
}
