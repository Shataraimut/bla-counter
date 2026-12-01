import type { AdapterObservation, AdapterResult } from "./javascript.js";
import { clip } from "./javascript.js";
import { readUleb } from "./registry.js";

export const WASM_SECTION_NAMES: Record<number, string> = {
  0: "custom",
  1: "type",
  2: "import",
  3: "function",
  4: "table",
  5: "memory",
  6: "global",
  7: "export",
  8: "start",
  9: "element",
  10: "code",
  11: "data",
  12: "data-count",
};

export function scanWasm(buf: Buffer, limits: { maxSections: number; maxExports: number }): AdapterResult {
  const limitations = ["Section/export inventory only; no lifting, decompilation or execution."];
  if (buf.length < 8 || buf.readUInt32LE(0) !== 0x6d736100) {
    return {
      observations: [
        {
          kind: "parser-observation",
          locator: "header",
          method: "wasm-sections",
          summary: "WASM magic bytes are missing or wrong.",
          trustClass: "tool-computed",
          detail: { parseFailed: true },
        },
      ],
      diagnostics: [{ level: "error", message: "invalid WASM magic" }],
      limitations,
    };
  }
  const version = buf.readUInt32LE(4);
  const sections: { id: number; name: string; size: number; offset: number }[] = [];
  const exportsList: { name: string; kind: number }[] = [];
  const customNames: string[] = [];
  let offset = 8;
  let truncated = false;

  try {
    while (offset < buf.length) {
      if (sections.length >= limits.maxSections) {
        truncated = true;
        break;
      }
      const id = buf[offset]!;
      offset += 1;
      const size = readUleb(buf, offset);
      const payloadStart = size.next;
      const payloadEnd = payloadStart + size.value;
      if (payloadEnd > buf.length) throw new Error("section extends past end of file");
      const name = WASM_SECTION_NAMES[id] ?? `unknown(${id})`;
      sections.push({ id, name, size: size.value, offset: payloadStart });

      if (id === 0 && customNames.length < 16) {
        const nameLen = readUleb(buf, payloadStart);
        const end = nameLen.next + nameLen.value;
        if (end <= payloadEnd) {
          customNames.push(clip(buf.subarray(nameLen.next, end).toString("utf8"), 60));
        }
      }
      if (id === 7) {
        const count = readUleb(buf, payloadStart);
        let p = count.next;
        for (let i = 0; i < count.value && i < limits.maxExports; i += 1) {
          const nameLen = readUleb(buf, p);
          const nameEnd = nameLen.next + nameLen.value;
          if (nameEnd + 2 > payloadEnd) throw new Error("export entry truncated");
          const exportName = buf.subarray(nameLen.next, nameEnd).toString("utf8");
          const kind = buf[nameEnd]!;
          exportsList.push({ name: clip(exportName, 80), kind });
          const index = readUleb(buf, nameEnd + 1);
          p = index.next;
        }
        if (count.value > limits.maxExports) truncated = true;
      }
      offset = payloadEnd;
    }
  } catch (err) {
    return {
      observations: [
        {
          kind: "parser-observation",
          locator: `section@${offset}`,
          method: "wasm-sections",
          summary: "WASM section walk failed before completion.",
          trustClass: "tool-computed",
          detail: { parseFailed: true, error: clip(err instanceof Error ? err.message : String(err), 160) },
        },
      ],
      diagnostics: [{ level: "error", message: "wasm section parse failed" }],
      limitations,
    };
  }

  const observations: AdapterObservation[] = [
    {
      kind: "parser-observation",
      locator: "sections",
      method: "wasm-sections",
      summary: `WASM v${version}: ${sections.length} section(s), ${exportsList.length} export(s).`,
      trustClass: "tool-computed",
      truncated,
      detail: {
        version,
        sections: sections.map((s) => ({ name: s.name, size: s.size })),
        exports: exportsList.slice(0, 40),
        customSections: customNames,
      },
    },
  ];
  if (customNames.length > 0) {
    observations.push({
      kind: "declared-metadata",
      locator: "custom-sections",
      method: "wasm-sections",
      summary: `Custom section names: ${customNames.slice(0, 8).join(", ")}`,
      trustClass: "untrusted-artifact",
      detail: { names: customNames },
    });
  }
  return { observations, diagnostics: [], limitations };
}
