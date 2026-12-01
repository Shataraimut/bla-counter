import type { FormatId } from "../core/schemas.js";
import type { AdapterResult } from "./javascript.js";

export interface FormatCapability {
  status: "tested" | "partial" | "detect-only" | "unsupported";
  operations: string[];
  limitations: string[];
}

export const FORMAT_CAPABILITIES: Record<FormatId, FormatCapability> = {
  javascript: {
    status: "tested",
    operations: ["js.inventory", "js.strings-comments", "js.parse-diagnostics", "js.semantics", "integrity.audit"],
    limitations: ["Declaration inventory only; behavior requires a registered fixture plan."],
  },
  python: {
    status: "partial",
    operations: ["python.inventory", "integrity.audit"],
    limitations: ["Heuristic structural line inventory; Python AST analysis is deferred (P4.1)."],
  },
  wasm: {
    status: "tested",
    operations: ["wasm.inventory", "integrity.audit"],
    limitations: ["Section/export inventory only; no code lifting or decompilation."],
  },
  asar: {
    status: "partial",
    operations: ["asar.inventory", "unseal.static", "unseal.loader-eval", "integrity.audit"],
    limitations: ["Bounded header inventory; archive extraction happens only inside lla_unseal; real-Electron compatibility untested beyond the generated fixture."],
  },
  sqlite: {
    status: "partial",
    operations: ["sqlite.inventory", "integrity.audit"],
    limitations: ["Fixed read-only sqlite_master query; no arbitrary SQL, extensions or user functions."],
  },
  safetensors: { status: "detect-only", operations: [], limitations: ["Metadata adapter deferred (P4.3)."] },
  gguf: { status: "detect-only", operations: [], limitations: ["Metadata adapter deferred (P4.3)."] },
  native: {
    status: "detect-only",
    operations: ["unseal.static"],
    limitations: ["Detection and static unseal (asar/zip/raw containers, embedded-key AES/XOR/RC4); no native code analysis."],
  },
  dex: { status: "detect-only", operations: [], limitations: ["Detection only; no DEX analysis."] },
  unknown: { status: "unsupported", operations: [], limitations: ["Unrecognized format; analysis is unsupported."] },
};

export function detectFormatByPathAndHead(filePath: string, head: Buffer): FormatId {
  const lower = filePath.toLowerCase();
  const magic = (offset: number, length: number): string => head.subarray(offset, offset + length).toString("latin1");

  if (magic(0, 4) === "\u0000asm") return "wasm";
  if (magic(0, 16) === "SQLite format 3\u0000") return "sqlite";
  if (magic(0, 4) === "GGUF") return "gguf";
  if (magic(0, 4) === "dex\n") return "dex";
  if (magic(0, 2) === "MZ") return "native";
  if (magic(0, 4) === "\u007fELF") return "native";

  if (lower.endsWith(".wasm")) return "wasm";
  if (lower.endsWith(".asar")) return "asar";
  if (lower.endsWith(".sqlite") || lower.endsWith(".db")) return "sqlite";
  if (lower.endsWith(".safetensors")) return "safetensors";
  if (lower.endsWith(".gguf")) return "gguf";
  if (/\.(js|mjs|cjs|jsx|ts|tsx|mts|cts)$/.test(lower)) return "javascript";
  if (lower.endsWith(".py")) return "python";
  if (/\.(exe|dll|so|dylib|node)$/.test(lower)) return "native";
  if (lower.endsWith(".dex")) return "dex";
  if (lower.endsWith(".safetensors")) return "safetensors";

  // ASAR has no magic; accept a plausible 16-byte header + JSON at offset 16 only when extension says so.
  if (head.length >= 17 && head[0] === 4) {
    const jsonLen = head.readUInt32LE(12);
    if (jsonLen > 0 && jsonLen < 16 * 1024 * 1024 && head[16] === 0x7b) return "asar";
  }
  return "unknown";
}

const ULEB_MAX = 5;

export function readUleb(buf: Buffer, offset: number): { value: number; next: number } {
  let value = 0;
  let shift = 0;
  let pos = offset;
  for (let i = 0; i < ULEB_MAX; i += 1) {
    if (pos >= buf.length) throw new Error("truncated LEB128");
    const byte = buf[pos]!;
    pos += 1;
    value |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return { value: value >>> 0, next: pos };
    shift += 7;
  }
  throw new Error("LEB128 too long");
}

export function parseResult(partial: Partial<AdapterResult>): AdapterResult {
  return {
    observations: partial.observations ?? [],
    diagnostics: partial.diagnostics ?? [],
    limitations: partial.limitations ?? [],
    unsupported: partial.unsupported,
    inventory: partial.inventory,
  };
}
