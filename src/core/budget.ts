import { BlcError } from "./errors.js";
import type { Usage } from "./schemas.js";

export interface BudgetProfile {
  name: "default" | "lab";
  maxBytesRead: number;
  maxWallMs: number;
  maxCalls: number;
  maxTargetBytes: number;
  maxResponseBytes: number;
  maxEvidencePage: number;
  maxArchiveEntries: number;
  maxJsonDepth: number;
  maxReportBytes: number;
  maxHashRecheckBytes: number;
}

const MiB = 1024 * 1024;

export const BUDGET_PROFILES: Record<"default" | "lab", BudgetProfile> = {
  default: {
    name: "default",
    maxBytesRead: 64 * MiB,
    maxWallMs: 30_000,
    maxCalls: 32,
    maxTargetBytes: 64 * MiB,
    maxResponseBytes: 16 * 1024,
    maxEvidencePage: 100,
    maxArchiveEntries: 1024,
    maxJsonDepth: 32,
    maxReportBytes: 48 * 1024,
    maxHashRecheckBytes: 64 * MiB,
  },
  lab: {
    name: "lab",
    maxBytesRead: 256 * MiB,
    maxWallMs: 120_000,
    maxCalls: 64,
    maxTargetBytes: 256 * MiB,
    maxResponseBytes: 64 * 1024,
    maxEvidencePage: 200,
    maxArchiveEntries: 4096,
    maxJsonDepth: 48,
    maxReportBytes: 128 * 1024,
    maxHashRecheckBytes: 256 * MiB,
  },
};

export class BudgetGovernor {
  readonly profile: BudgetProfile;
  private readonly now: () => number;
  private readonly startedAt: number;
  private bytesRead = 0;
  private calls = 0;
  private workerWallMs = 0;

  constructor(profile: BudgetProfile, now: () => number = () => performance.now()) {
    this.profile = profile;
    this.now = now;
    this.startedAt = now();
  }

  startCall(): void {
    if (this.calls + 1 > this.profile.maxCalls) {
      throw new BlcError("BUDGET_EXCEEDED", "tool-call budget exhausted", {
        calls: this.calls,
        maxCalls: this.profile.maxCalls,
      });
    }
    this.checkWall();
    this.calls += 1;
  }

  chargeBytes(n: number): void {
    if (!Number.isFinite(n) || n < 0) {
      throw new BlcError("MALFORMED_INPUT", "invalid byte accounting");
    }
    if (this.bytesRead + n > this.profile.maxBytesRead) {
      throw new BlcError("BUDGET_EXCEEDED", "read budget exhausted", {
        bytesRead: this.bytesRead,
        requested: n,
        maxBytesRead: this.profile.maxBytesRead,
      });
    }
    this.bytesRead += n;
  }

  chargeBytesPartial(n: number): number {
    const remaining = Math.max(0, this.profile.maxBytesRead - this.bytesRead);
    const granted = Math.min(n, remaining);
    this.bytesRead += granted;
    return granted;
  }

  remainingBytes(): number {
    return Math.max(0, this.profile.maxBytesRead - this.bytesRead);
  }

  checkWall(): void {
    const elapsed = this.now() - this.startedAt;
    if (elapsed > this.profile.maxWallMs) {
      throw new BlcError("BUDGET_EXCEEDED", "wall-clock budget exhausted", {
        elapsedMs: Math.round(elapsed),
        maxWallMs: this.profile.maxWallMs,
      });
    }
  }

  recordWorkerWall(ms: number): void {
    this.workerWallMs += Math.max(0, ms);
  }

  wallElapsedMs(): number {
    return Math.max(0, this.now() - this.startedAt);
  }

  usage(outputBytes = 0): Usage {
    return {
      calls: this.calls,
      bytesRead: this.bytesRead,
      workerWallMs: Math.round(this.workerWallMs),
      outputBytes,
      tokensMeasured: null,
    };
  }
}
