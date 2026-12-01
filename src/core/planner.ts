import { BlcError } from "./errors.js";
import { FORMAT_CAPABILITIES } from "../adapters/registry.js";
import type { FormatId } from "./schemas.js";

export interface PlanComputation {
  operationIds: string[];
  obligations: string[];
  estimate: { bytes: number; note: string };
  limitations: string[];
}

const QUESTION_PATTERNS: { pattern: RegExp; operations: string[] }[] = [
  { pattern: /\b(format|kind|type|detect|protected|protection|obfuscat)/i, operations: ["detect"] },
  { pattern: /\b(export|interface|api|function|declaration|callspec|signature)/i, operations: ["inventory"] },
  { pattern: /\b(string|comment|metadata|diagnostic|instruction|injection|decoy)/i, operations: ["strings-comments"] },
  { pattern: /\b(equal|equivalence|identity|arithmetic|overflows?|claim|semantics?)/i, operations: ["semantics"] },
  { pattern: /\b(integrity|signature|hash|manifest|trust)/i, operations: ["integrity"] },
];

export function planQuestion(question: string, format: FormatId, targetBytes: number, trustEnabled: boolean): PlanComputation {
  const trimmed = question.trim();
  if (trimmed.length === 0 || trimmed.length > 512) {
    throw new BlcError("MALFORMED_INPUT", "question must be 1..512 characters");
  }
  const capability = FORMAT_CAPABILITIES[format];
  const limitations: string[] = [...capability.limitations];
  const obligations: string[] = [];

  if (capability.status === "unsupported" || capability.operations.length === 0) {
    return {
      operationIds: [],
      obligations: ["UNSUPPORTED_FORMAT: no adapter operations exist for this format"],
      estimate: { bytes: 0, note: "nothing is executed for unsupported formats" },
      limitations,
    };
  }

  const requested: string[] = [];
  for (const q of QUESTION_PATTERNS) {
    if (q.pattern.test(trimmed)) {
      for (const op of q.operations) {
        if (!requested.includes(op)) requested.push(op);
      }
    }
  }
  if (requested.length === 0) requested.push("inventory", "detect");

  const operationIds: string[] = [];
  for (const short of requested) {
    const resolved =
      short === "detect"
        ? "detect.structural"
        : short === "integrity"
          ? "integrity.audit"
          : format === "javascript"
            ? `js.${short}`
            : `${format}.${short}`;
    const allowed = resolved === "detect.structural" || capability.operations.includes(resolved);
    if (allowed) operationIds.push(resolved);
    else obligations.push(`UNSUPPORTED_OPERATION: ${resolved} is not implemented for ${format}`);
  }

  if (operationIds.includes("js.semantics")) {
    obligations.push("SEMANTICS: identity claims are proved only over the bounded enumeration domain.");
  }
  if (operationIds.includes("integrity.audit")) {
    obligations.push("INTEGRITY: signature validity and key trust are reported separately.");
  }
  if (trustEnabled && operationIds.includes("detect.structural")) {
    obligations.push("PROVENANCE: manifest confirmation is reported separately from blind classification.");
  }
  if (operationIds.length === 0) {
    obligations.push("NO_OPERATIONS: nothing further can be inspected for this question under the adapter matrix");
  }

  limitations.push("Budget estimates are conservative guesses, not guarantees.");
  return {
    operationIds,
    obligations,
    estimate: { bytes: Math.min(targetBytes * 2, Number.MAX_SAFE_INTEGER), note: "upper-bound read estimate for a single pass" },
    limitations,
  };
}
