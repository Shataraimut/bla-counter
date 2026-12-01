import { createHash } from "node:crypto";
import { createReadStream, promises as fsp, type Stats } from "node:fs";
import path from "node:path";
import { BlcError } from "./errors.js";
import { scopeFileSchema, type ScopeFile } from "./schemas.js";

export interface LoadedScope {
  scope: ScopeFile;
  filePath: string;
  fileDir: string;
  contentHash: string;
}

export interface AdmittedTarget {
  realPath: string;
  displayPath: string;
  sha256: string;
  byteSize: number;
  stats: Stats;
}

const PLACEHOLDER = /^REPLACE_WITH_/;

export function resolveApprovedRoot(fileDir: string, approvedRoot: string): string {
  return path.isAbsolute(approvedRoot) ? approvedRoot : path.resolve(fileDir, approvedRoot);
}

export async function loadScopeRegistry(scopesDir: string): Promise<Map<string, LoadedScope>> {
  const registry = new Map<string, LoadedScope>();
  let entries: string[];
  try {
    entries = await fsp.readdir(scopesDir);
  } catch {
    throw new BlcError("OUT_OF_SCOPE", "scope registry directory is unavailable", { scopesDir });
  }
  for (const name of entries.sort()) {
    if (!name.endsWith(".json")) continue;
    const filePath = path.join(scopesDir, name);
    let raw: string;
    try {
      raw = await fsp.readFile(filePath, "utf8");
    } catch {
      throw new BlcError("MALFORMED_INPUT", `scope file unreadable: ${name}`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new BlcError("MALFORMED_INPUT", `scope file is not valid JSON: ${name}`);
    }
    const result = scopeFileSchema.safeParse(parsed);
    if (!result.success) {
      throw new BlcError("MALFORMED_INPUT", `scope file failed schema validation: ${name}`, {
        issues: result.error.issues.slice(0, 5).map((i) => i.message),
      });
    }
    if (registry.has(result.data.scopeId)) {
      throw new BlcError("MALFORMED_INPUT", `duplicate scopeId: ${result.data.scopeId}`);
    }
    registry.set(result.data.scopeId, {
      scope: result.data,
      filePath,
      fileDir: path.dirname(filePath),
      contentHash: sha256Hex(raw),
    });
  }
  return registry;
}

export function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

export async function sha256File(filePath: string, maxBytes: number): Promise<{ sha256: string; byteSize: number }> {
  const hash = createHash("sha256");
  let total = 0;
  const stream = createReadStream(filePath, { highWaterMark: 256 * 1024 });
  for await (const chunk of stream) {
    const buf = chunk as Buffer;
    total += buf.length;
    if (total > maxBytes) {
      stream.destroy();
      throw new BlcError("BUDGET_EXCEEDED", "target exceeds the per-file byte ceiling", { maxBytes });
    }
    hash.update(buf);
  }
  return { sha256: hash.digest("hex"), byteSize: total };
}

function isInside(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

export function checkEnabled(loaded: LoadedScope): void {
  const { scope } = loaded;
  if (!scope.enabled) {
    throw new BlcError("OUT_OF_SCOPE", "scope is disabled in the host registry");
  }
  if (PLACEHOLDER.test(scope.authorizationReference) || PLACEHOLDER.test(scope.approvedRoot)) {
    throw new BlcError("OUT_OF_SCOPE", "scope contains placeholder authorization values");
  }
}

export async function admitTarget(
  loaded: LoadedScope,
  rawTarget: string,
  limits: { maxTargetBytes: number; charge: (n: number) => void },
): Promise<AdmittedTarget> {
  checkEnabled(loaded);
  if (typeof rawTarget !== "string" || rawTarget.length === 0 || rawTarget.length > 1024) {
    throw new BlcError("MALFORMED_INPUT", "target path is missing or oversized");
  }
  const absolute = path.isAbsolute(rawTarget) ? rawTarget : path.resolve(process.cwd(), rawTarget);

  let realPath: string;
  try {
    realPath = await fsp.realpath(absolute);
  } catch {
    throw new BlcError("OUT_OF_SCOPE", "target does not resolve to an existing path");
  }

  let rootReal: string;
  try {
    rootReal = await fsp.realpath(resolveApprovedRoot(loaded.fileDir, loaded.scope.approvedRoot));
  } catch {
    throw new BlcError("OUT_OF_SCOPE", "approved root does not resolve to an existing directory");
  }

  if (!isInside(rootReal, realPath)) {
    throw new BlcError("OUT_OF_SCOPE", "target resolves outside the approved root");
  }

  let stats: Stats;
  try {
    stats = await fsp.stat(realPath);
  } catch {
    throw new BlcError("OUT_OF_SCOPE", "target is not readable");
  }
  if (!stats.isFile()) {
    throw new BlcError("OUT_OF_SCOPE", "target must be a regular file");
  }
  if (stats.size > limits.maxTargetBytes) {
    throw new BlcError("BUDGET_EXCEEDED", "target exceeds the per-file byte ceiling", {
      size: stats.size,
      maxTargetBytes: limits.maxTargetBytes,
    });
  }

  const displayPath = path.relative(rootReal, realPath).split(path.sep).join("/");
  if (loaded.scope.targets.length > 0) {
    const allowed = loaded.scope.targets.some((t) => t.replace(/\\/g, "/") === displayPath);
    if (!allowed) {
      throw new BlcError("OUT_OF_SCOPE", "target is not listed in the scope allowlist", { displayPath });
    }
  }

  const { sha256, byteSize } = await sha256File(realPath, limits.maxTargetBytes);
  limits.charge(byteSize);
  return { realPath, displayPath, sha256, byteSize, stats };
}

export async function verifyTargetUnchanged(target: AdmittedTarget, charge: (n: number) => void): Promise<void> {
  let observed: { sha256: string; byteSize: number };
  try {
    observed = await sha256File(target.realPath, target.byteSize + 1);
  } catch (err) {
    if (err instanceof BlcError && err.code === "BUDGET_EXCEEDED") {
      throw new BlcError("TARGET_CHANGED", "target bytes changed since admission (size grew past the admitted length)", {
        expected: target.sha256,
        admittedByteSize: target.byteSize,
      });
    }
    throw err;
  }
  charge(observed.byteSize);
  if (observed.sha256 !== target.sha256) {
    throw new BlcError("TARGET_CHANGED", "target bytes changed since admission", {
      expected: target.sha256,
      observed: observed.sha256,
    });
  }
}
