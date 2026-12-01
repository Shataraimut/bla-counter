import { inflateRawSync } from "node:zlib";

export interface ExtractedEntry {
  path: string;
  data: Buffer;
}

export interface ContainerHit {
  kind: "asar" | "zip" | "raw";
  offset: number;
  entries: number;
}

export interface ContainerExtraction {
  containers: ContainerHit[];
  entries: ExtractedEntry[];
}

const MAX_ENTRIES = 256;
const MAX_ENTRY_BYTES = 24 * 1024 * 1024;
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
const MAX_ASAR_HEADER = 16 * 1024 * 1024;
const MAX_ASAR_SCAN_HITS = 64;
export const RAW_BLOB_MARKER = "#BLC-SEALED#";

interface AsarNode {
  files?: Record<string, AsarNode>;
  size?: number;
  offset?: string;
}

function parseAsarAt(bytes: Buffer, offset: number): { entries: ExtractedEntry[]; dataBase: number } | null {
  if (offset + 16 > bytes.length) return null;
  if (bytes.readUInt32LE(offset) !== 4) return null;
  const headerTotal = bytes.readUInt32LE(offset + 4);
  const jsonLen = bytes.readUInt32LE(offset + 12);
  if (jsonLen <= 2 || jsonLen > MAX_ASAR_HEADER) return null;
  if (headerTotal < jsonLen || headerTotal > jsonLen + 64) return null;
  const jsonStart = offset + 16;
  if (jsonStart + jsonLen > bytes.length || bytes[jsonStart] !== 0x7b) return null;
  let header: unknown;
  try {
    header = JSON.parse(bytes.subarray(jsonStart, jsonStart + jsonLen).toString("utf8"));
  } catch {
    return null;
  }
  const root = header as AsarNode;
  if (!root || typeof root !== "object" || typeof root.files !== "object" || root.files === null) return null;
  const dataBase = offset + 8 + headerTotal;
  if (dataBase > bytes.length) return null;

  const entries: ExtractedEntry[] = [];
  let total = 0;
  const walk = (node: AsarNode, prefix: string, depth: number): void => {
    if (depth > 32 || entries.length >= MAX_ENTRIES) return;
    const files = node.files ?? {};
    for (const name of Object.keys(files)) {
      const child = files[name]!;
      const entryPath = prefix ? `${prefix}/${name}` : name;
      if (child.files) {
        walk(child, entryPath, depth + 1);
        continue;
      }
      const size = typeof child.size === "number" && Number.isInteger(child.size) ? child.size : 0;
      const relOffset = typeof child.offset === "string" ? Number(child.offset) : NaN;
      if (!Number.isInteger(relOffset) || relOffset < 0 || size <= 0 || size > MAX_ENTRY_BYTES) continue;
      const start = dataBase + relOffset;
      if (start + size > bytes.length || total + size > MAX_TOTAL_BYTES) continue;
      total += size;
      entries.push({ path: entryPath, data: bytes.subarray(start, start + size) });
    }
  };
  walk(root, "", 0);
  return { entries, dataBase };
}

function findAsar(bytes: Buffer): { offset: number; entries: ExtractedEntry[] } | null {
  const needle = Buffer.from([4, 0, 0, 0]);
  let pos = 0;
  let hits = 0;
  while (hits < MAX_ASAR_SCAN_HITS) {
    const idx = bytes.indexOf(needle, pos);
    if (idx < 0) break;
    hits += 1;
    pos = idx + 1;
    const parsed = parseAsarAt(bytes, idx);
    if (parsed && parsed.entries.length > 0) return { offset: idx, entries: parsed.entries };
  }
  return null;
}

function findZip(bytes: Buffer): ExtractedEntry[] | null {
  if (bytes.length < 22) return null;
  const minEocd = Math.max(0, bytes.length - 66_000);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= minEocd; i -= 1) {
    if (bytes.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = bytes.readUInt16LE(eocd + 10);
  const cdSize = bytes.readUInt32LE(eocd + 12);
  const cdOffset = bytes.readUInt32LE(eocd + 16);
  let cdStart = -1;
  let shift = 0;
  for (const candidate of [cdOffset, eocd - cdSize]) {
    if (candidate >= 0 && candidate + 4 <= bytes.length && bytes.readUInt32LE(candidate) === 0x02014b50) {
      cdStart = candidate;
      shift = candidate - cdOffset;
      break;
    }
  }
  if (cdStart < 0) return null;

  const entries: ExtractedEntry[] = [];
  let total = 0;
  let pos = cdStart;
  for (let n = 0; n < count && n < MAX_ENTRIES; n += 1) {
    if (pos + 46 > bytes.length || bytes.readUInt32LE(pos) !== 0x02014b50) break;
    const method = bytes.readUInt16LE(pos + 10);
    const compSize = bytes.readUInt32LE(pos + 20);
    const nameLen = bytes.readUInt16LE(pos + 28);
    const extraLen = bytes.readUInt16LE(pos + 30);
    const commentLen = bytes.readUInt16LE(pos + 32);
    const localOffset = bytes.readUInt32LE(pos + 42) + shift;
    const name = bytes.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    pos += 46 + nameLen + extraLen + commentLen;
    if (compSize === 0 || compSize > MAX_ENTRY_BYTES || total + compSize > MAX_TOTAL_BYTES) continue;
    if (localOffset < 0 || localOffset + 30 > bytes.length || bytes.readUInt32LE(localOffset) !== 0x04034b50) continue;
    const lName = bytes.readUInt16LE(localOffset + 26);
    const lExtra = bytes.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lName + lExtra;
    if (dataStart + compSize > bytes.length) continue;
    const raw = bytes.subarray(dataStart, dataStart + compSize);
    let data: Buffer;
    if (method === 0) {
      data = raw;
    } else if (method === 8) {
      try {
        data = inflateRawSync(raw, { maxOutputLength: MAX_ENTRY_BYTES });
      } catch {
        continue;
      }
    } else {
      continue;
    }
    if (data.length === 0) continue;
    total += data.length;
    entries.push({ path: name, data });
  }
  return entries.length > 0 ? entries : null;
}

function findRawBlobs(bytes: Buffer): { offset: number; entries: ExtractedEntry[] } | null {
  const marker = Buffer.from(RAW_BLOB_MARKER, "latin1");
  const entries: ExtractedEntry[] = [];
  let pos = 0;
  let first = -1;
  while (entries.length < 8) {
    const idx = bytes.indexOf(marker, pos);
    if (idx < 0) break;
    if (first < 0) first = idx;
    pos = idx + marker.length;
    const lenOffset = idx + marker.length;
    if (lenOffset + 4 > bytes.length) break;
    const len = bytes.readUInt32LE(lenOffset);
    if (len === 0 || len > MAX_ENTRY_BYTES || lenOffset + 4 + len > bytes.length) continue;
    entries.push({ path: `raw-blob-${entries.length + 1}.bin`, data: bytes.subarray(lenOffset + 4, lenOffset + 4 + len) });
  }
  return entries.length > 0 ? { offset: first, entries } : null;
}

export function extractContainers(bytes: Buffer): ContainerExtraction {
  const containers: ContainerHit[] = [];
  const entries: ExtractedEntry[] = [];
  const asar = findAsar(bytes);
  if (asar) {
    containers.push({ kind: "asar", offset: asar.offset, entries: asar.entries.length });
    entries.push(...asar.entries);
  }
  const zip = findZip(bytes);
  if (zip) {
    containers.push({ kind: "zip", offset: -1, entries: zip.length });
    entries.push(...zip);
  }
  const raw = findRawBlobs(bytes);
  if (raw) {
    containers.push({ kind: "raw", offset: raw.offset, entries: raw.entries.length });
    entries.push(...raw.entries);
  }
  return { containers, entries };
}
