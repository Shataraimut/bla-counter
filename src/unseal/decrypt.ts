import { createDecipheriv, createHash } from "node:crypto";

const MAX_KEYS = 32;
const MAX_DIGESTS = 64;
const MIN_PLAINTEXT = 64;
const TEXT_CAP = 4 * 1024 * 1024;

export interface KeyCandidate {
  bytes: Buffer;
  fingerprint: string;
  source: "hex" | "base64" | "raw" | "loader-eval";
}

export interface KeyHarvest {
  keys: KeyCandidate[];
  digests: string[];
}

export interface DecryptAttempt {
  scheme: string;
  keyFingerprint: string;
  plaintext: Buffer;
  printable: number;
  jsSignals: number;
  digestMatched: string | null;
}

function fingerprintOf(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 16);
}

export function jsSignalCount(text: string): number {
  let count = 0;
  for (const needle of ["module.exports", "exports.", "require(", "function ", "function(", "=>", "const ", "var ", "let "]) {
    let pos = 0;
    for (;;) {
      const idx = text.indexOf(needle, pos);
      if (idx < 0) break;
      count += 1;
      pos = idx + needle.length;
      if (count > 64) return count;
    }
  }
  return count;
}

export function printableRatio(buf: Buffer): number {
  const total = Math.min(buf.length, 4096);
  if (total === 0) return 0;
  let printable = 0;
  for (let i = 0; i < total; i += 1) {
    const b = buf[i]!;
    if ((b >= 0x20 && b <= 0x7e) || b === 0x09 || b === 0x0a || b === 0x0d) printable += 1;
  }
  return printable / total;
}

// Keys must already live inside the artifact: literal hex/base64 material in loader
// code or printable strings in the binary. No external key source is consulted.
export function harvestKeyMaterial(texts: string[]): KeyHarvest {
  const keys: KeyCandidate[] = [];
  const digests: string[] = [];
  const seenKeys = new Set<string>();
  const seenDigests = new Set<string>();
  let consumed = 0;
  const pushKey = (bytes: Buffer, source: KeyCandidate["source"]): void => {
    if (keys.length >= MAX_KEYS) return;
    if (bytes.length < 16 || bytes.length > 32) return;
    const fp = fingerprintOf(bytes);
    if (seenKeys.has(fp)) return;
    seenKeys.add(fp);
    keys.push({ bytes, fingerprint: fp, source });
  };
  const pushDigest = (hex: string): void => {
    if (digests.length >= MAX_DIGESTS) return;
    const lower = hex.toLowerCase();
    if (seenDigests.has(lower)) return;
    seenDigests.add(lower);
    digests.push(lower);
  };
  for (const text of texts) {
    if (consumed >= TEXT_CAP) break;
    const slice = text.length > TEXT_CAP - consumed ? text.slice(0, TEXT_CAP - consumed) : text;
    consumed += slice.length;

    const literal = /Buffer\.from\(\s*["']([0-9a-zA-Z+/=]{16,128})["']\s*,\s*["'](hex|base64)["']\s*\)/g;
    for (const match of slice.matchAll(literal)) {
      const data = match[1]!;
      const enc = match[2] === "hex" ? "hex" : "base64";
      try {
        const bytes = Buffer.from(data, enc);
        pushKey(bytes.length > 32 ? bytes.subarray(0, 32) : bytes, enc);
      } catch {
        continue;
      }
    }
    for (const match of slice.matchAll(/\b[0-9a-fA-F]{64}\b/g)) {
      const hex = match[0];
      try {
        pushKey(Buffer.from(hex, "hex"), "hex");
      } catch {
        continue;
      }
      pushDigest(hex);
    }
    for (const match of slice.matchAll(/\b[0-9a-fA-F]{32}\b/g)) {
      try {
        pushKey(Buffer.from(match[0], "hex"), "hex");
      } catch {
        continue;
      }
    }
    for (const match of slice.matchAll(/\b[A-Za-z0-9+/]{43}=/g)) {
      try {
        const bytes = Buffer.from(match[0], "base64");
        if (bytes.length === 32) pushKey(bytes, "base64");
      } catch {
        continue;
      }
    }
    for (const match of slice.matchAll(/\b[A-Za-z0-9+/]{22}==/g)) {
      try {
        const bytes = Buffer.from(match[0], "base64");
        if (bytes.length === 16) pushKey(bytes, "base64");
      } catch {
        continue;
      }
    }
  }
  return { keys, digests };
}

function xorApply(blob: Buffer, key: Buffer): Buffer {
  const out = Buffer.alloc(blob.length);
  for (let i = 0; i < blob.length; i += 1) out[i] = blob[i]! ^ key[i % key.length]!;
  return out;
}

function rc4Apply(blob: Buffer, key: Buffer): Buffer {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) s[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i += 1) {
    j = (j + s[i]! + key[i % key.length]!) & 0xff;
    const t = s[i]!;
    s[i] = s[j]!;
    s[j] = t;
  }
  const out = Buffer.alloc(blob.length);
  let i = 0;
  j = 0;
  for (let n = 0; n < blob.length; n += 1) {
    i = (i + 1) & 0xff;
    j = (j + s[i]!) & 0xff;
    const t = s[i]!;
    s[i] = s[j]!;
    s[j] = t;
    out[n] = blob[n]! ^ s[(s[i]! + s[j]!) & 0xff]!;
  }
  return out;
}

export interface DecryptProbe {
  scheme: string;
  key: KeyCandidate;
  plaintext: Buffer;
}

export const DECRYPT_SCHEMES = ["aes-*-gcm", "aes-*-cbc", "rc4", "xor"] as const;

function aesDecrypt(blob: Buffer, key: Buffer, mode: "gcm" | "cbc"): Buffer | null {
  try {
    if (mode === "gcm") {
      if (blob.length <= 28) return null;
      const iv = blob.subarray(0, 12);
      const tag = blob.subarray(blob.length - 16);
      const ciphertext = blob.subarray(12, blob.length - 16);
      const decipher = createDecipheriv(key.length === 32 ? "aes-256-gcm" : "aes-128-gcm", key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    }
    if (blob.length <= 32) return null;
    const iv = blob.subarray(0, 16);
    const ciphertext = blob.subarray(16);
    const decipher = createDecipheriv(key.length === 32 ? "aes-256-cbc" : "aes-128-cbc", key, iv);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    return null;
  }
}

export interface PlaintextVerdict {
  printable: number;
  jsSignals: number;
  digestMatched: string | null;
}

export function evaluatePlaintext(plaintext: Buffer, digests: Set<string>): PlaintextVerdict | null {
  if (plaintext.length < MIN_PLAINTEXT) return null;
  const sha = createHash("sha256").update(plaintext).digest("hex");
  const digestMatched = digests.has(sha) ? sha : null;
  const printable = printableRatio(plaintext);
  const text = plaintext.toString("utf8");
  if (digestMatched === null) {
    if (printable < 0.9) return null;
    if (text.includes("\uFFFD")) return null;
    if (jsSignalCount(text) < 3) return null;
  }
  return { printable, jsSignals: jsSignalCount(text), digestMatched };
}

export function tryDecrypt(blob: Buffer, harvest: KeyHarvest): DecryptAttempt | null {
  if (blob.length < MIN_PLAINTEXT + 16) return null;
  const digestSet = new Set(harvest.digests);
  const evaluate = (scheme: string, key: KeyCandidate, plaintext: Buffer): DecryptAttempt | null => {
    const verdict = evaluatePlaintext(plaintext, digestSet);
    if (!verdict) return null;
    return { scheme, keyFingerprint: key.fingerprint, plaintext, printable: verdict.printable, jsSignals: verdict.jsSignals, digestMatched: verdict.digestMatched };
  };
  for (const key of harvest.keys.slice(0, MAX_KEYS)) {
    if (key.bytes.length === 16 || key.bytes.length === 32) {
      const gcm = aesDecrypt(blob, key.bytes, "gcm");
      if (gcm) {
        const attempt = evaluate(key.bytes.length === 32 ? "aes-256-gcm" : "aes-128-gcm", key, gcm);
        if (attempt) return attempt;
      }
      const cbc = aesDecrypt(blob, key.bytes, "cbc");
      if (cbc) {
        const attempt = evaluate(key.bytes.length === 32 ? "aes-256-cbc" : "aes-128-cbc", key, cbc);
        if (attempt) return attempt;
      }
    }
    const rc4 = rc4Apply(blob, key.bytes);
    const rc4Attempt = evaluate("rc4", key, rc4);
    if (rc4Attempt) return rc4Attempt;
    const xor = xorApply(blob, key.bytes);
    const xorAttempt = evaluate("xor", key, xor);
    if (xorAttempt) return xorAttempt;
  }
  return null;
}
