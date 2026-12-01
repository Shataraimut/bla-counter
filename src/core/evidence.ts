import { canonicalize, evidenceRecordSchema, type EvidenceKind, type EvidenceRecord, type TrustClass } from "./schemas.js";
import { sha256Hex } from "./admission.js";

export interface EvidenceInput {
  targetSha256: string;
  kind: EvidenceKind;
  locator: string;
  method: string;
  toolVersion: string;
  summary: string;
  trustClass: TrustClass;
  truncated?: boolean;
  detail?: Record<string, unknown>;
}

export class EvidenceLedger {
  private readonly byId = new Map<string, EvidenceRecord>();
  private readonly order: string[] = [];

  static idFor(targetSha256: string, kind: string, locator: string, method: string, toolVersion: string, contentHash: string): string {
    const basis = canonicalize({ targetSha256, kind, locator, method, toolVersion, contentHash });
    return "ev-" + sha256Hex(basis).slice(0, 32);
  }

  add(input: EvidenceInput): EvidenceRecord {
    const contentHash = sha256Hex(
      canonicalize({ summary: input.summary, detail: input.detail ?? null, truncated: input.truncated ?? false }),
    );
    const id = EvidenceLedger.idFor(input.targetSha256, input.kind, input.locator, input.method, input.toolVersion, contentHash);
    const existing = this.byId.get(id);
    if (existing) return existing;
    const record: EvidenceRecord = evidenceRecordSchema.parse({
      schemaVersion: "1.0",
      id,
      targetSha256: input.targetSha256,
      kind: input.kind,
      locator: input.locator.slice(0, 256),
      method: input.method.slice(0, 128),
      toolVersion: input.toolVersion.slice(0, 64),
      summary: input.summary.slice(0, 600),
      contentHash,
      truncated: input.truncated ?? false,
      trustClass: input.trustClass,
      ...(input.detail ? { detail: input.detail } : {}),
    });
    this.byId.set(id, record);
    this.order.push(id);
    return record;
  }

  get(id: string): EvidenceRecord | undefined {
    return this.byId.get(id);
  }

  list(start = 0, limit = Number.MAX_SAFE_INTEGER): EvidenceRecord[] {
    return this.order.slice(start, start + limit).map((id) => this.byId.get(id)!);
  }

  get count(): number {
    return this.order.length;
  }

  snapshotHash(): string {
    return sha256Hex(this.order.join(",")).slice(0, 16);
  }

  allIds(): string[] {
    return [...this.order];
  }
}
