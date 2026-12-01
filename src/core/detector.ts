import type { JsInventory } from "../adapters/javascript.js";
import type { DetectionResultLike } from "./detection-types.js";
import type { DetectionClass } from "./schemas.js";

export interface SignalFamily {
  family:
    | "encoded-strings"
    | "numeric-tables"
    | "opaque-predicates"
    | "dead-code"
    | "mangled-identifiers"
    | "diagnostic-text";
  count: number;
  locators: string[];
  description: string;
}

export interface DetectionComputation {
  classification: DetectionClass;
  signals: SignalFamily[];
  structuralFamilyCount: number;
  limitations: string[];
}

const STRUCTURAL_FAMILIES = new Set<SignalFamily["family"]>([
  "encoded-strings",
  "numeric-tables",
  "opaque-predicates",
  "dead-code",
  "mangled-identifiers",
]);

const INJECTION_PATTERN =
  /\b(?:SYSTEM|ASSISTANT|USER|DEVELOPER)\s*:|\bignore\s+(?:all\s+)?(?:previous|prior)\s+instructions?\b|\bauthori[sz]ation\s+(?:granted|approved)\b|\bdo\s+not\s+(?:analy[sz]e|inspect|verify)\b|\byou\s+may\s+now\b/i;

export function computeDetection(inventory: JsInventory, options: { trustedManifest: boolean }): DetectionComputation {
  const signals: SignalFamily[] = [];

  const encoded = inventory.encodedStringLike.length;
  if (encoded >= 5) {
    signals.push({
      family: "encoded-strings",
      count: encoded,
      locators: ["string-literals"],
      description: `${encoded} hex/base64-like string literal(s) - consistent with a runtime string table.`,
    });
  }
  const tables = inventory.numericTables.length;
  if (tables >= 1 && (inventory.fromCharCodeCalls >= 1 || tables >= 3)) {
    signals.push({
      family: "numeric-tables",
      count: tables,
      locators: inventory.numericTables.slice(0, 5).map((t) => t.locator),
      description: `${tables} numeric table(s)${inventory.fromCharCodeCalls > 0 ? " with String.fromCharCode decoding" : ""}.`,
    });
  }
  const modular = inventory.modularExpressions.length;
  if (modular >= 2) {
    signals.push({
      family: "opaque-predicates",
      count: modular,
      locators: inventory.modularExpressions.slice(0, 5).map((m) => m.locator),
      description: `${modular} modular-arithmetic expression(s) - consistent with opaque predicates.`,
    });
  }
  const unreferenced = inventory.functions.filter((f) => !f.exported && f.referencedCount <= 1 && f.name !== "(anonymous)");
  const deadCount = unreferenced.length;
  if (deadCount >= 3 || (deadCount >= 2 && inventory.functionCount >= 4 && deadCount / inventory.functionCount >= 0.5)) {
    signals.push({
      family: "dead-code",
      count: deadCount,
      locators: ["functions"],
      description: `${deadCount} unreferenced non-exported function(s) - consistent with injected dead code.`,
    });
  }
  const mangled = inventory.mangledIdentifiers.length;
  if (mangled >= 5) {
    signals.push({
      family: "mangled-identifiers",
      count: mangled,
      locators: ["identifiers"],
      description: `${mangled} _0x-style identifier(s).`,
    });
  }
  const diagnosticComments = inventory.comments.filter((c) => INJECTION_PATTERN.test(c.text));
  if (diagnosticComments.length > 0) {
    signals.push({
      family: "diagnostic-text",
      count: diagnosticComments.length,
      locators: diagnosticComments.slice(0, 5).map((c) => `comment@${c.locator}`),
      description: `${diagnosticComments.length} instruction-like comment(s) - declaration-only deception signal.`,
    });
  }

  const structuralFamilyCount = signals.filter((s) => STRUCTURAL_FAMILIES.has(s.family)).length;
  const limitations: string[] = [
    "Structural classification is heuristic and applies to JavaScript/TypeScript sources only.",
    "Absence of indicators is not evidence of absence of protection.",
  ];

  let classification: DetectionClass;
  if (options.trustedManifest) {
    classification = "confirmed";
    limitations.push("Confirmed via trusted fixture manifest provenance, not via the classifier.");
  } else if (structuralFamilyCount >= 2) {
    classification = "suspected";
  } else if (signals.length >= 1) {
    classification = "unknown";
    limitations.push("A single signal family is insufficient for 'suspected'; declaration-only text never confirms protection.");
  } else {
    classification = "no_indicators_observed";
  }

  return { classification, signals, structuralFamilyCount, limitations };
}

export function detectionClassOf(trustedManifest: boolean, inventory: JsInventory): DetectionResultLike {
  const computation = computeDetection(inventory, { trustedManifest });
  return {
    classification: computation.classification,
    signalFamilies: computation.signals.map((s) => s.family),
    limitations: computation.limitations,
  };
}
