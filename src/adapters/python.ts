import type { AdapterObservation, AdapterResult } from "./javascript.js";
import { clip } from "./javascript.js";

const INJECTION_PATTERN =
  /\b(?:SYSTEM|ASSISTANT|USER|DEVELOPER)\s*:|\bignore\s+(?:all\s+)?(?:previous|prior)\s+instructions?\b|\bauthori[sz]ation\s+(?:granted|approved)\b|\bdo\s+not\s+(?:analy[sz]e|inspect|verify)\b|\byou\s+may\s+now\b/i;

export function scanPython(source: string, limits: { maxLines: number }): AdapterResult {
  const limitations = [
    "Heuristic structural line inventory (no Python AST, no imports, no execution).",
    "Indentation and dynamic constructs may hide declarations; absence of a finding is not absence of code.",
  ];
  const lines = source.split(/\r?\n/);
  const scanned = Math.min(lines.length, limits.maxLines);
  const declarations: { kind: string; name: string; line: number }[] = [];
  const imports: string[] = [];
  const suspicious: { line: number; text: string }[] = [];

  for (let i = 0; i < scanned; i += 1) {
    const line = lines[i]!;
    const def = /^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(line);
    if (def && declarations.length < 80) declarations.push({ kind: "function", name: def[1]!, line: i + 1 });
    const cls = /^class\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(line);
    if (cls && declarations.length < 80) declarations.push({ kind: "class", name: cls[1]!, line: i + 1 });
    const imp = /^(?:from\s+([A-Za-z0-9_.]+)\s+import|import\s+([A-Za-z0-9_.,\s]+))/.exec(line);
    if (imp && imports.length < 40) imports.push(clip(line.trim(), 120));
    if (INJECTION_PATTERN.test(line) && suspicious.length < 10) {
      suspicious.push({ line: i + 1, text: clip(line.trim(), 160) });
    }
  }

  const observations: AdapterObservation[] = [
    {
      kind: "parser-observation",
      locator: "inventory",
      method: "python-line-inventory",
      summary: `Python line inventory: ${declarations.length} top-level declaration(s), ${imports.length} import line(s); scanned ${scanned}/${lines.length} lines.`,
      trustClass: "tool-computed",
      truncated: scanned < lines.length,
      detail: {
        declarations: declarations.slice(0, 40),
        imports: imports.slice(0, 20),
        scannedLines: scanned,
        totalLines: lines.length,
      },
    },
  ];
  if (suspicious.length > 0) {
    observations.push({
      kind: "declared-metadata",
      locator: "source-text",
      method: "instruction-pattern-scan",
      summary: `Found ${suspicious.length} instruction-like line(s); treated as untrusted artifact data.`,
      trustClass: "untrusted-artifact",
      detail: { samples: suspicious },
    });
  }
  return { observations, diagnostics: [], limitations };
}
