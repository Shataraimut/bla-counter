import { createHash } from "node:crypto";
import { extractContainers } from "./containers.js";
import { harvestKeyMaterial, jsSignalCount, printableRatio, tryDecrypt } from "./decrypt.js";

const STRING_HARVEST_CAP = 2 * 1024 * 1024;
const MAX_BLOBS = 24;

export interface UnsealedFile {
  virtualPath: string;
  size: number;
  sha256: string;
  kind: "plaintext-js" | "loader" | "other";
  scheme: string | null;
  keyFingerprint: string | null;
  digestMatched: string | null;
  jsSignals: number;
  printable: number;
  data: Buffer;
}

export interface UnsealOutcome {
  containers: { kind: string; offset: number; entries: number }[];
  files: UnsealedFile[];
  mainVirtualPath: string | null;
  keyCandidates: number;
  digestsDeclared: number;
  digestsConfirmed: number;
  durationMs: number;
  loaders: string[];
  ciphertexts: { name: string; bytes: Buffer }[];
  digests: string[];
}

function sha256Of(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function harvestStrings(bytes: Buffer): string[] {
  const out: string[] = [];
  let budget = 0;
  let narrow: number[] = [];
  const flushNarrow = (): void => {
    if (narrow.length >= 8 && budget < STRING_HARVEST_CAP) {
      out.push(Buffer.from(narrow).toString("latin1"));
      budget += narrow.length;
    }
    narrow = [];
  };
  for (let i = 0; i < bytes.length && budget < STRING_HARVEST_CAP; i += 1) {
    const b = bytes[i]!;
    if ((b >= 0x20 && b <= 0x7e) || b === 0x09 || b === 0x0a || b === 0x0d) {
      narrow.push(b);
      if (narrow.length > 4096) flushNarrow();
    } else {
      flushNarrow();
    }
  }
  flushNarrow();

  let wide: number[] = [];
  const flushWide = (): void => {
    if (wide.length >= 8 && budget < STRING_HARVEST_CAP) {
      out.push(String.fromCharCode(...wide));
      budget += wide.length;
    }
    wide = [];
  };
  for (let i = 0; i + 1 < bytes.length && budget < STRING_HARVEST_CAP; i += 1) {
    const lo = bytes[i]!;
    const hi = bytes[i + 1]!;
    if (hi === 0 && ((lo >= 0x20 && lo <= 0x7e) || lo === 0x09 || lo === 0x0a || lo === 0x0d)) {
      wide.push(lo);
      i += 1;
      if (wide.length > 2048) flushWide();
    } else {
      flushWide();
    }
  }
  flushWide();
  return out;
}

function classifyText(data: Buffer): { kind: UnsealedFile["kind"]; signals: number; printable: number } {
  const printable = printableRatio(data);
  if (printable < 0.85) return { kind: "other", signals: 0, printable };
  const text = data.toString("utf8");
  if (text.includes("\uFFFD")) return { kind: "other", signals: 0, printable };
  const signals = jsSignalCount(text);
  if (signals < 3) return { kind: "other", signals, printable };
  const loaderish = /createDecipheriv|setAuthTag|createCipheriv|createHash\(\s*["']sha256["']\s*\)/.test(text);
  if (loaderish && signals <= 10) return { kind: "loader", signals, printable };
  return { kind: "plaintext-js", signals, printable };
}

export function pickMain(files: UnsealedFile[]): UnsealedFile | null {
  const candidates = files.filter((f) => f.kind === "plaintext-js");
  const score = (f: UnsealedFile): number => {
    const hasExports = f.data.toString("utf8").includes("module.exports") ? 1_000_000 : 0;
    return (f.digestMatched !== null ? 1_000_000_000 : 0) + hasExports + f.jsSignals * 1000 + f.size;
  };
  return candidates.length > 0 ? candidates.reduce((a, b) => (score(a) >= score(b) ? a : b)) : null;
}

export function unsealBuffer(input: Buffer): UnsealOutcome {
  const started = Date.now();
  const { containers, entries } = extractContainers(input);

  const texts: string[] = [];
  texts.push(input.toString("latin1").slice(0, STRING_HARVEST_CAP));
  texts.push(...harvestStrings(input));
  for (const entry of entries) texts.push(entry.data.toString("latin1"));
  const harvest = harvestKeyMaterial(texts);

  const files: UnsealedFile[] = [];
  const pending: { virtualPath: string; blob: Buffer }[] = [];
  const seenPaths = new Set<string>();
  const push = (file: UnsealedFile): void => {
    let virtualPath = file.virtualPath;
    let n = 1;
    while (seenPaths.has(virtualPath)) {
      virtualPath = `${file.virtualPath}.${n}`;
      n += 1;
    }
    seenPaths.add(virtualPath);
    files.push({ ...file, virtualPath });
  };

  for (const entry of entries) {
    const { kind, signals, printable } = classifyText(entry.data);
    if (kind === "other") {
      pending.push({ virtualPath: entry.path, blob: entry.data });
      continue;
    }
    push({
      virtualPath: entry.path,
      size: entry.data.length,
      sha256: sha256Of(entry.data),
      kind,
      scheme: null,
      keyFingerprint: null,
      digestMatched: null,
      jsSignals: signals,
      printable,
      data: entry.data,
    });
  }

  let digestsConfirmed = 0;
  const failedBlobs: { name: string; bytes: Buffer }[] = [];
  for (const { virtualPath, blob } of pending.slice(0, MAX_BLOBS)) {
    const attempt = tryDecrypt(blob, harvest);
    if (attempt) {
      if (attempt.digestMatched !== null) digestsConfirmed += 1;
      push({
        virtualPath: `${virtualPath}.dec.js`,
        size: attempt.plaintext.length,
        sha256: sha256Of(attempt.plaintext),
        kind: "plaintext-js",
        scheme: attempt.scheme,
        keyFingerprint: attempt.keyFingerprint,
        digestMatched: attempt.digestMatched,
        jsSignals: attempt.jsSignals,
        printable: attempt.printable,
        data: attempt.plaintext,
      });
    } else {
      failedBlobs.push({ name: virtualPath, bytes: blob });
      push({
        virtualPath,
        size: blob.length,
        sha256: sha256Of(blob),
        kind: "other",
        scheme: null,
        keyFingerprint: null,
        digestMatched: null,
        jsSignals: 0,
        printable: 0,
        data: blob,
      });
    }
  }

  // A plain unsealed module target (no container, no blob) still qualifies when the
  // bytes are already valid JavaScript.
  if (entries.length === 0) {
    const { kind, signals, printable } = classifyText(input);
    if (kind !== "other") {
      push({
        virtualPath: "input.js",
        size: input.length,
        sha256: sha256Of(input),
        kind,
        scheme: null,
        keyFingerprint: null,
        digestMatched: null,
        jsSignals: signals,
        printable,
        data: input,
      });
    }
  }

  const main = pickMain(files);

  const loaders = files
    .filter((f) => f.kind === "loader")
    .map((f) => f.data.toString("utf8"))
    .slice(0, 3);

  return {
    containers,
    files,
    mainVirtualPath: main ? main.virtualPath : null,
    keyCandidates: harvest.keys.length,
    digestsDeclared: harvest.digests.length,
    digestsConfirmed,
    durationMs: Date.now() - started,
    loaders,
    ciphertexts: failedBlobs.slice(0, 4),
    digests: harvest.digests,
  };
}
