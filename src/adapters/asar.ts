import type { AdapterObservation, AdapterResult } from "./javascript.js";
import { clip } from "./javascript.js";

export interface AsarEntryInfo {
  path: string;
  size: number;
}

interface AsarNode {
  files?: Record<string, AsarNode>;
  size?: number;
  offset?: string;
  unpacked?: boolean;
}

export function parseAsarHeader(buf: Buffer, limits: { maxEntries: number; maxDepth: number }): AdapterResult {
  const limitations = [
    "Bounded header inventory only; no extraction, no unpacked-file access.",
    "Header layout follows the Chromium pickle convention; validated against generated fixtures, not a real Electron archive.",
  ];
  if (buf.length < 17 || buf.readUInt32LE(0) !== 4) {
    return {
      observations: [
        {
          kind: "parser-observation",
          locator: "header",
          method: "asar-header",
          summary: "ASAR pickle header is missing or unexpected.",
          trustClass: "tool-computed",
          detail: { parseFailed: true },
        },
      ],
      diagnostics: [{ level: "error", message: "invalid ASAR header" }],
      limitations,
    };
  }
  const jsonLen = buf.readUInt32LE(12);
  if (jsonLen <= 0 || jsonLen > 16 * 1024 * 1024 || 16 + jsonLen > buf.length) {
    return {
      observations: [
        {
          kind: "parser-observation",
          locator: "header",
          method: "asar-header",
          summary: "ASAR header length is implausible; refusing to parse.",
          trustClass: "tool-computed",
          detail: { parseFailed: true, jsonLen },
        },
      ],
      diagnostics: [{ level: "error", message: "implausible asar header length" }],
      limitations,
    };
  }
  let header: unknown;
  try {
    header = JSON.parse(buf.subarray(16, 16 + jsonLen).toString("utf8"));
  } catch {
    return {
      observations: [
        {
          kind: "parser-observation",
          locator: "header",
          method: "asar-header",
          summary: "ASAR header JSON failed to parse.",
          trustClass: "tool-computed",
          detail: { parseFailed: true },
        },
      ],
      diagnostics: [{ level: "error", message: "asar header JSON invalid" }],
      limitations,
    };
  }

  const entries: AsarEntryInfo[] = [];
  let truncated = false;
  const walk = (node: AsarNode, prefix: string, depth: number): void => {
    if (truncated) return;
    if (depth > limits.maxDepth) {
      truncated = true;
      return;
    }
    const files = node.files ?? {};
    for (const name of Object.keys(files).sort()) {
      if (entries.length >= limits.maxEntries) {
        truncated = true;
        return;
      }
      const child = files[name]!;
      const entryPath = prefix ? `${prefix}/${name}` : name;
      if (child.files) {
        walk(child, entryPath, depth + 1);
      } else {
        entries.push({ path: clip(entryPath, 160), size: typeof child.size === "number" ? child.size : 0 });
      }
    }
  };
  const root = header as AsarNode;
  if (root && typeof root === "object" && root.files) {
    walk(root, "", 0);
  } else {
    return {
      observations: [
        {
          kind: "parser-observation",
          locator: "header",
          method: "asar-header",
          summary: "ASAR header has no file table.",
          trustClass: "tool-computed",
          detail: { parseFailed: true },
        },
      ],
      diagnostics: [{ level: "error", message: "asar header without files table" }],
      limitations,
    };
  }

  const observations: AdapterObservation[] = [
    {
      kind: "parser-observation",
      locator: "entries",
      method: "asar-header",
      summary: `ASAR inventory: ${entries.length} file entr(ies) listed.`,
      trustClass: "tool-computed",
      truncated,
      detail: { entries: entries.slice(0, 40), totalListed: entries.length, truncated },
    },
  ];
  return { observations, diagnostics: [], limitations };
}
