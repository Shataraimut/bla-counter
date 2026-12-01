import { randomBytes } from "node:crypto";
import { BlcError } from "./errors.js";
import type { BudgetGovernor } from "./budget.js";
import type { AdmittedTarget, LoadedScope } from "./admission.js";
import { EvidenceLedger } from "./evidence.js";
import type { ClaimRecord, DetectionClass, FormatId, TestPlan } from "./schemas.js";

export type SessionPhase = "admitted" | "detected" | "planned" | "inspecting" | "reported";

export interface DetectionOutcome {
  classification: DetectionClass;
  provenance: "trusted-manifest" | "none";
  signalFamilies: { family: string; count: number; evidenceId: string }[];
  evidenceIds: string[];
  limitations: string[];
}

export interface PlanOutcome {
  question: string;
  operationIds: string[];
  obligations: string[];
  estimate: { bytes: number; note: string };
  limitations: string[];
}

export interface OperationPage {
  operationId: string;
  queryHash: string;
  snapshot: string;
  evidenceIds: string[];
}

export interface TestRunRecord {
  runId: string;
  planId: string;
  targetSha256: string;
  passed: number;
  failed: number;
  timedOut: number;
  results: {
    assertionId: string;
    status: "match" | "mismatch" | "error" | "timeout" | "skipped";
    observed: unknown;
    expected: unknown;
    detail?: string;
  }[];
  oracleId: string;
  durationMs: number;
  evidenceIds: string[];
}

export interface Session {
  id: string;
  secret: Buffer;
  createdAt: number;
  lastUsedAt: number;
  phase: SessionPhase;
  loadedScope: LoadedScope;
  scopeHash: string;
  target: AdmittedTarget;
  format: FormatId;
  governor: BudgetGovernor;
  ledger: EvidenceLedger;
  claims: ClaimRecord[];
  detection?: DetectionOutcome;
  plan?: PlanOutcome;
  opPages: Map<string, OperationPage>;
  tests: TestRunRecord[];
  warnings: string[];
  sandboxEnabled: boolean;
}

export const SESSION_IDLE_MS = 30 * 60 * 1000;

export class SessionStore {
  private readonly sessions = new Map<string, Session>();
  private readonly now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  create(
    loadedScope: LoadedScope,
    target: AdmittedTarget,
    format: FormatId,
    governor: BudgetGovernor,
    sandboxEnabled: boolean,
  ): Session {
    this.sweep();
    const id = "s-" + randomBytes(12).toString("hex");
    const session: Session = {
      id,
      secret: randomBytes(32),
      createdAt: this.now(),
      lastUsedAt: this.now(),
      phase: "admitted",
      loadedScope,
      scopeHash: loadedScope.contentHash,
      target,
      format,
      governor,
      ledger: new EvidenceLedger(),
      claims: [],
      opPages: new Map(),
      tests: [],
      warnings: [],
      sandboxEnabled,
    };
    this.sessions.set(id, session);
    return session;
  }

  get(id: string): Session {
    const session = this.sessions.get(id);
    if (!session) {
      throw new BlcError("MALFORMED_INPUT", "unknown session id");
    }
    if (this.now() - session.lastUsedAt > SESSION_IDLE_MS) {
      this.sessions.delete(id);
      throw new BlcError("MALFORMED_INPUT", "session expired (idle limit reached)");
    }
    session.lastUsedAt = this.now();
    return session;
  }

  sweep(): void {
    const cutoff = this.now() - SESSION_IDLE_MS;
    for (const [id, s] of this.sessions) {
      if (s.lastUsedAt < cutoff) this.sessions.delete(id);
    }
  }

  get size(): number {
    return this.sessions.size;
  }
}

export function advancePhase(session: Session, next: SessionPhase): void {
  const order: SessionPhase[] = ["admitted", "detected", "planned", "inspecting", "reported"];
  const current = order.indexOf(session.phase);
  const wanted = order.indexOf(next);
  if (wanted === current) return;
  if (next === "reported") {
    session.phase = "reported";
    return;
  }
  if (wanted < current) {
    throw new BlcError("MALFORMED_INPUT", `invalid lifecycle transition: ${session.phase} -> ${next}`);
  }
  session.phase = next;
}

export function requireSandbox(session: Session): void {
  if (!session.sandboxEnabled) {
    throw new BlcError("SANDBOX_UNAVAILABLE", "fixture execution is disabled because sandbox controls are unproven on this host");
  }
}

export interface RegisteredPlanLookup {
  get(planId: string): TestPlan | undefined;
}
