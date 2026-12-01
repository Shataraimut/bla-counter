import { promises as fsp } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { BlcError } from "./errors.js";
import {
  EMPTY_USAGE,
  TOOL_VERSION,
  labManifestSchema,
  plansRegistrySchema,
  type DetectionClass,
  type Envelope,
  type FixtureEntry,
  type FormatId,
  type LabManifest,
  type PlansRegistry,
  type TestPlan,
  type Usage,
} from "./schemas.js";
import { BUDGET_PROFILES, BudgetGovernor } from "./budget.js";
import {
  admitTarget,
  loadScopeRegistry,
  sha256File,
  verifyTargetUnchanged,
  type AdmittedTarget,
  type LoadedScope,
} from "./admission.js";
import {
  SessionStore,
  advancePhase,
  requireSandbox,
  type Session,
  type TestRunRecord,
} from "./sessions.js";
import { computeDetection } from "./detector.js";
import { planQuestion } from "./planner.js";
import { scanJavaScript, scanJavaScriptStringsComments, type AdapterObservation, type AdapterResult, type JsInventory } from "../adapters/javascript.js";
import { detectFormatByPathAndHead, FORMAT_CAPABILITIES } from "../adapters/registry.js";
import { scanWasm } from "../adapters/wasm.js";
import { parseAsarHeader } from "../adapters/asar.js";
import { scanPython } from "../adapters/python.js";
import { scanSqlite } from "../adapters/sqlite.js";
import { evidencePage, errorEnvelope, fitEnvelope, makeEnvelope } from "./report.js";
import { validateClaimAgainstEvidence } from "./claims.js";
import { runAssertion, probeSandbox, workerPath, type SandboxProbe, type AssertionOutcome } from "../verification/harness.js";
import { auditIntegrity, loadTrustedKeyFingerprints } from "../verification/integrity.js";
import { recoverTarget } from "../recovery/recover.js";
import { unsealBuffer, pickMain, type UnsealedFile } from "../unseal/unseal.js";
import { runLoaderEval } from "../unseal/loader-eval.js";
import { queryHashOf } from "./cursor.js";

export interface ServiceConfig {
  scopeDir: string;
  fixturesDir: string;
  sandboxEnabled?: boolean;
  recoveryDir?: string;
  unsealedDir?: string;
  now?: () => number;
}

interface OpenData {
  sessionId: string;
  scopeId: string;
  target: { displayPath: string; sha256: string; byteSize: number };
  format: FormatId;
  capability: { status: string; operations: string[]; limitations: string[] };
  budgetProfile: string;
  sandboxEnabled: boolean;
}

interface DetectData {
  classification: string;
  provenance: "trusted-manifest" | "none";
  format: FormatId;
  signals: { family: string; count: number; description: string; evidenceId: string }[];
  evidenceIds: string[];
  limitations: string[];
}

interface InspectData {
  format: FormatId;
  operationIds: string[];
  observations: {
    evidenceId: string;
    kind: string;
    locator: string;
    method: string;
    summary: string;
    trustClass: string;
  }[];
  inventory: Record<string, unknown> | null;
  diagnostics: { level: string; message: string }[];
  limitations: string[];
  unsupported: boolean;
  page: { total: number; cap: number };
}

interface EvidenceData {
  items: unknown[];
  total: number;
  pageIndex: number;
  snapshot: string;
}

interface TestData {
  run: TestRunRecord;
  targetSha256: string;
}

interface RecoverData {
  planId: string;
  targetSha256: string;
  recoveredPath: string;
  originalBytes: number;
  recoveredBytes: number;
  removedBytes: number;
  acceptedDeletions: number;
  rounds: number;
  gridSize: number;
  verification: { total: number; passed: number; failed: number; timedOut: number };
}

interface UnsealData {
  planId: string;
  sealed: { targetSha256: string; byteSize: number };
  containers: { kind: string; offset: number; entries: number }[];
  files: {
    virtualPath: string;
    kind: string;
    size: number;
    sha256: string;
    scheme: string | null;
    keyFingerprint: string | null;
    digestMatched: boolean;
  }[];
  keyCandidates: number;
  digests: { declared: number; confirmed: number };
  loaderEval: { status: string; calls: number; keysCaptured: number } | null;
  derived: { sessionId: string; fixtureId: string; planId: string; mainPath: string; sha256: string } | null;
  durationMs: number;
}

interface ReportData {
  reportId: string;
  generatedAt: string;
  target: { path: string; sha256: string; byteSize: number; format: FormatId };
  scope: { scopeId: string; file: string };
  detection: { classification: string; provenance: string } | null;
  plan: { operationIds: string[]; obligations: string[] } | null;
  tests: { runId: string; planId: string; passed: number; failed: number; timedOut: number }[];
  claims: unknown[];
  evidence: { total: number; items: unknown[]; pageIndex: number };
  limitations: string[];
  sandboxEnabled: boolean;
}

interface DoctorData {
  node: string;
  platform: string;
  sandbox: { enabled: boolean; workerPresent: boolean; probe: SandboxProbe };
  scopes: { directory: string; count: number; ids: string[] };
  fixtures: { manifestsPresent: boolean; plansPresent: boolean };
  limits: typeof BUDGET_PROFILES.default;
}

interface BenchmarkArm {
  tp: number;
  fp: number;
  tn: number;
  fn: number;
  abstained: number;
}

interface BenchmarkData {
  manifestId: string;
  mode: "offline-mock";
  evaluated: number;
  excluded: { nonJavaScript: number; unknownLabel: number; integrityMismatch: number };
  naive: BenchmarkArm;
  lla: BenchmarkArm;
  byLabel: { label: string; total: number; llaCorrect: number; naiveCorrect: number }[];
  attempts: { fixtureId: string; label: string; expected: string; lla: string; naive: boolean }[];
  tokensMeasured: null;
  limitations: string[];
}

const MANIFEST_CAP = 4 * 1024 * 1024;
const BENCH_FIXTURE_CAP = 8 * 1024 * 1024;

function emptyArm(): BenchmarkArm {
  return { tp: 0, fp: 0, tn: 0, fn: 0, abstained: 0 };
}

function isPositive(classification: string): boolean {
  return classification === "suspected" || classification === "confirmed";
}

function naiveClassify(source: string): boolean {
  return /String\.fromCharCode|atob\(|eval\(/.test(source);
}

export class BlcService {
  private readonly config: Required<Pick<ServiceConfig, "scopeDir" | "fixturesDir" | "sandboxEnabled" | "recoveryDir" | "unsealedDir">> & { now: () => number };
  private readonly sessions: SessionStore;
  private manifestEntries: FixtureEntry[] | undefined;
  private plans: PlansRegistry | null | undefined;

  constructor(config: ServiceConfig) {
    this.config = {
      scopeDir: config.scopeDir,
      fixturesDir: config.fixturesDir,
      sandboxEnabled: config.sandboxEnabled ?? true,
      recoveryDir: config.recoveryDir ?? path.resolve(process.cwd(), "out", "recovery"),
      unsealedDir: config.unsealedDir ?? process.env.LLA_UNSEALED_DIR ?? path.resolve(process.cwd(), "out", "unsealed"),
      now: config.now ?? (() => Date.now()),
    };
    this.sessions = new SessionStore(this.config.now);
  }

  private async guard<T>(sessionId: unknown, fn: (session: Session | null) => Promise<Envelope<T>>): Promise<Envelope<T>> {
    let session: Session | null = null;
    try {
      if (sessionId !== undefined && sessionId !== null && sessionId !== "") {
        session = this.sessions.get(String(sessionId));
      }
      return await fn(session);
    } catch (err) {
      return errorEnvelope(err, session?.governor.usage() ?? EMPTY_USAGE) as Envelope<T>;
    }
  }

  private finish<T>(session: Session | null, env: Envelope<T>, maxBytes?: number): Envelope<T> {
    const limit = maxBytes ?? session?.governor.profile.maxResponseBytes ?? BUDGET_PROFILES.default.maxResponseBytes;
    return fitEnvelope({ ...env, warnings: [...(session?.warnings ?? []), ...env.warnings] }, limit);
  }

  private async readHead(filePath: string, bytes = 64): Promise<Buffer> {
    const handle = await fsp.open(filePath, "r");
    try {
      const buffer = Buffer.alloc(bytes);
      const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  private async readText(session: Session): Promise<string> {
    const text = await fsp.readFile(session.target.realPath, "utf8");
    session.governor.chargeBytes(Buffer.byteLength(text, "utf8"));
    return text;
  }

  private async readBuffer(session: Session): Promise<Buffer> {
    const buffer = await fsp.readFile(session.target.realPath);
    session.governor.chargeBytes(buffer.length);
    return buffer;
  }

  private addObservation(session: Session, observation: AdapterObservation) {
    return session.ledger.add({
      targetSha256: session.target.sha256,
      kind: observation.kind,
      locator: observation.locator,
      method: observation.method,
      toolVersion: TOOL_VERSION,
      summary: observation.summary,
      trustClass: observation.trustClass,
      truncated: observation.truncated,
      detail: observation.detail,
    });
  }

  private async getManifestEntries(): Promise<FixtureEntry[]> {
    if (this.manifestEntries !== undefined) return this.manifestEntries;
    const dir = path.join(this.config.fixturesDir, "manifests");
    const entries: FixtureEntry[] = [];
    try {
      const names = (await fsp.readdir(dir)).filter((n) => n.endsWith(".json")).sort();
      for (const name of names) {
        try {
          const raw = await fsp.readFile(path.join(dir, name), "utf8");
          if (raw.length > MANIFEST_CAP) continue;
          const parsed = labManifestSchema.safeParse(JSON.parse(raw));
          if (parsed.success) entries.push(...parsed.data.entries);
        } catch {
          continue;
        }
      }
    } catch {
      this.manifestEntries = entries;
      return this.manifestEntries;
    }
    try {
      const dirs = (await fsp.readdir(this.config.unsealedDir)).sort();
      for (const name of dirs.slice(0, 256)) {
        try {
          const raw = await fsp.readFile(path.join(this.config.unsealedDir, name, "manifest-entry.json"), "utf8");
          if (raw.length > MANIFEST_CAP) continue;
          const parsed = labManifestSchema.safeParse(JSON.parse(raw));
          if (parsed.success) entries.push(...parsed.data.entries);
        } catch {
          continue;
        }
      }
    } catch {
      // no derived fixtures have been produced yet
    }
    this.manifestEntries = entries;
    return entries;
  }

  private async findManifestEntry(session: Session): Promise<FixtureEntry | null> {
    const entries = await this.getManifestEntries();
    return entries.find((e) => e.sha256 === session.target.sha256) ?? null;
  }

  private async getPlans(): Promise<PlansRegistry | null> {
    if (this.plans !== undefined) return this.plans;
    const filePath = path.join(this.config.fixturesDir, "plans", "plans.json");
    try {
      const raw = await fsp.readFile(filePath, "utf8");
      if (raw.length > MANIFEST_CAP) {
        this.plans = null;
        return null;
      }
      const parsed = plansRegistrySchema.safeParse(JSON.parse(raw));
      this.plans = parsed.success ? parsed.data : null;
    } catch {
      this.plans = null;
    }
    return this.plans;
  }

  private async trustedFingerprints(session: Session): Promise<string[]> {
    const keys = session.loadedScope.scope.trustedKeys ?? [];
    if (keys.length === 0) return [];
    try {
      return await loadTrustedKeyFingerprints(session.loadedScope.fileDir, keys);
    } catch (err) {
      session.warnings.push(`trusted key file could not be loaded: ${err instanceof Error ? err.message : "unknown error"}`);
      return [];
    }
  }

  async open(args: { scopeId?: unknown; target?: unknown }): Promise<Envelope<OpenData>> {
    return this.guard(undefined, async () => {
      if (typeof args?.scopeId !== "string" || typeof args?.target !== "string") {
        throw new BlcError("MALFORMED_INPUT", "scopeId and target are required strings");
      }
      const registry = await loadScopeRegistry(this.config.scopeDir);
      const loaded = registry.get(args.scopeId);
      if (!loaded) throw new BlcError("OUT_OF_SCOPE", "unknown scopeId");

      const governor = new BudgetGovernor(BUDGET_PROFILES[loaded.scope.budgetProfile]);
      governor.startCall();
      const target = await admitTarget(loaded, args.target, {
        maxTargetBytes: governor.profile.maxTargetBytes,
        charge: (n) => governor.chargeBytes(n),
      });
      const head = await this.readHead(target.realPath);
      governor.chargeBytes(head.length);
      const format = detectFormatByPathAndHead(target.realPath, head);
      const session = this.sessions.create(loaded, target, format, governor, this.config.sandboxEnabled);
      const capability = FORMAT_CAPABILITIES[format];
      return this.finish(
        session,
        makeEnvelope<OpenData>({
          status: "ok",
          data: {
            sessionId: session.id,
            scopeId: loaded.scope.scopeId,
            target: { displayPath: target.displayPath, sha256: target.sha256, byteSize: target.byteSize },
            format,
            capability: { status: capability.status, operations: capability.operations, limitations: capability.limitations },
            budgetProfile: governor.profile.name,
            sandboxEnabled: session.sandboxEnabled,
          },
          usage: governor.usage(),
        }),
      );
    });
  }

  async detect(args: { sessionId?: unknown }): Promise<Envelope<DetectData>> {
    return this.guard(args?.sessionId, async (session) => {
      const s = session!;
      s.governor.startCall();
      s.governor.checkWall();
      if (s.detection) {
        return this.finish(
          s,
          makeEnvelope<DetectData>({
            status: "ok",
            data: {
              classification: s.detection.classification,
              provenance: s.detection.provenance,
              format: s.format,
              signals: s.detection.signalFamilies.map((x) => ({ family: x.family, count: x.count, description: "", evidenceId: x.evidenceId })),
              evidenceIds: s.detection.evidenceIds,
              limitations: s.detection.limitations,
            },
            usage: s.governor.usage(),
          }),
        );
      }

      await verifyTargetUnchanged(s.target, (n) => s.governor.chargeBytes(n));
      const entry = await this.findManifestEntry(s);
      const trustedManifest =
        entry !== null && entry.format === "javascript" && entry.protectedBy !== "none";

      const evidenceIds: string[] = [];
      const signals: DetectData["signals"] = [];
      let classification: string;
      let limitations: string[] = [];
      let provenance: "trusted-manifest" | "none" = trustedManifest ? "trusted-manifest" : "none";

      if (s.format === "javascript") {
        const source = await this.readText(s);
        const adapter = scanJavaScript(source);
        for (const observation of adapter.observations) evidenceIds.push(this.addObservation(s, observation).id);
        const inventory = adapter.inventory as JsInventory;
        const computation = computeDetection(inventory, { trustedManifest });
        classification = computation.classification;
        limitations = [...computation.limitations, ...adapter.limitations];
        for (const signal of computation.signals) {
          const record = s.ledger.add({
            targetSha256: s.target.sha256,
            kind: "parser-observation",
            locator: `detection:${signal.family}`,
            method: "structural-detection",
            toolVersion: TOOL_VERSION,
            summary: signal.description,
            trustClass: "tool-computed",
            detail: { family: signal.family, count: signal.count, locators: signal.locators.slice(0, 8) },
          });
          evidenceIds.push(record.id);
          signals.push({ family: signal.family, count: signal.count, description: signal.description, evidenceId: record.id });
        }
      } else {
        classification = "unknown";
        limitations = [
          `Structural detection is implemented for JavaScript only; ${s.format} targets stop at format inventory.`,
          ...FORMAT_CAPABILITIES[s.format].limitations,
        ];
      }

      const classificationRecord = s.ledger.add({
        targetSha256: s.target.sha256,
        kind: "parser-observation",
        locator: "detection:classification",
        method: "detection-classification",
        toolVersion: TOOL_VERSION,
        summary: `Classification for ${s.format} target: ${classification}.`,
        trustClass: "tool-computed",
        detail: { classification, provenance, format: s.format, structuralFamilies: signals.length },
      });
      evidenceIds.push(classificationRecord.id);

      if (trustedManifest && entry) {
        const provenanceRecord = s.ledger.add({
          targetSha256: s.target.sha256,
          kind: "trusted-manifest",
          locator: "fixture-manifest",
          method: "fixture-provenance",
          toolVersion: TOOL_VERSION,
          summary: `Target matches host fixture manifest entry ${entry.fixtureId} (${entry.label}, protectedBy ${entry.protectedBy}).`,
          trustClass: "host-pinned",
          detail: { fixtureId: entry.fixtureId, label: entry.label, split: entry.split, seed: entry.seed, protectedBy: entry.protectedBy, planId: entry.planId },
        });
        evidenceIds.push(provenanceRecord.id);
      } else {
        provenance = "none";
      }

      s.detection = {
        classification: classification as DetectionClass,
        provenance,
        signalFamilies: signals.map((x) => ({ family: x.family, count: x.count, evidenceId: x.evidenceId })),
        evidenceIds,
        limitations,
      };
      advancePhase(s, "detected");
      return this.finish(
        s,
        makeEnvelope<DetectData>({
          status: "ok",
          data: { classification, provenance, format: s.format, signals, evidenceIds, limitations },
          usage: s.governor.usage(),
        }),
      );
    });
  }

  async plan(args: { sessionId?: unknown; question?: unknown }): Promise<Envelope<unknown>> {
    return this.guard(args?.sessionId, async (session) => {
      const s = session!;
      if (typeof args?.question !== "string" || args.question.trim().length === 0) {
        throw new BlcError("MALFORMED_INPUT", "question must be a non-empty string");
      }
      s.governor.startCall();
      s.governor.checkWall();
      const computation = planQuestion(
        args.question.slice(0, 512),
        s.format,
        s.target.byteSize,
        s.detection?.provenance === "trusted-manifest",
      );
      s.plan = {
        question: args.question.slice(0, 512),
        operationIds: computation.operationIds,
        obligations: computation.obligations,
        estimate: computation.estimate,
        limitations: computation.limitations,
      };
      advancePhase(s, "planned");
      return this.finish(
        s,
        makeEnvelope({
          status: "ok",
          data: { ...computation, format: s.format },
          usage: s.governor.usage(),
        }),
      );
    });
  }

  async inspect(args: { sessionId?: unknown }): Promise<Envelope<InspectData>> {
    return this.guard(args?.sessionId, async (session) => {
      const s = session!;
      s.governor.startCall();
      s.governor.checkWall();
      await verifyTargetUnchanged(s.target, (n) => s.governor.chargeBytes(n));

      const capability = FORMAT_CAPABILITIES[s.format];
      if (capability.operations.length === 0) {
        const message = `UNSUPPORTED_FORMAT: no adapter is implemented for ${s.format}`;
        s.warnings.push(message);
        advancePhase(s, "inspecting");
        return this.finish(
          s,
          makeEnvelope<InspectData>({
            status: "partial",
            data: {
              format: s.format,
              operationIds: [],
              observations: [],
              inventory: null,
              diagnostics: [],
              limitations: capability.limitations,
              unsupported: true,
              page: { total: 0, cap: s.governor.profile.maxEvidencePage },
            },
            usage: s.governor.usage(),
            warnings: [message],
          }),
        );
      }

      const bundles: AdapterResult[] = [];
      if (s.format === "javascript") {
        const source = await this.readText(s);
        bundles.push(scanJavaScript(source));
        bundles.push({
          observations: scanJavaScriptStringsComments(source),
          diagnostics: [],
          limitations: ["String/comment pass reports declarations only; encoded literals are byte observations."],
        });
      } else if (s.format === "python") {
        const source = await this.readText(s);
        bundles.push(scanPython(source, { maxLines: 8000 }));
      } else if (s.format === "wasm") {
        const buffer = await this.readBuffer(s);
        bundles.push(scanWasm(buffer, { maxSections: 64, maxExports: 256 }));
      } else if (s.format === "asar") {
        const buffer = await this.readBuffer(s);
        bundles.push(
          parseAsarHeader(buffer, {
            maxEntries: s.governor.profile.maxArchiveEntries,
            maxDepth: Math.min(16, s.governor.profile.maxJsonDepth),
          }),
        );
      } else if (s.format === "sqlite") {
        bundles.push(await scanSqlite(s.target.realPath, { maxObjects: 64 }));
        s.governor.chargeBytes(s.target.byteSize);
      }

      if (capability.operations.includes("integrity.audit")) {
        const fingerprints = await this.trustedFingerprints(s);
        try {
          bundles.push(await auditIntegrity(s.target.realPath, s.target.sha256, fingerprints));
        } catch (err) {
          s.warnings.push(`integrity audit failed: ${err instanceof Error ? err.message : "unknown error"}`);
        }
      }

      const observations: InspectData["observations"] = [];
      const diagnostics: InspectData["diagnostics"] = [];
      const limitations: string[] = [...capability.limitations];
      let inventorySummary: Record<string, unknown> | null = null;

      for (const bundle of bundles) {
        for (const observation of bundle.observations.slice(0, s.governor.profile.maxEvidencePage)) {
          const record = this.addObservation(s, observation);
          observations.push({
            evidenceId: record.id,
            kind: record.kind,
            locator: record.locator,
            method: record.method,
            summary: record.summary,
            trustClass: record.trustClass,
          });
        }
        diagnostics.push(...bundle.diagnostics);
        limitations.push(...bundle.limitations);
        if (bundle.inventory) {
          const inv = bundle.inventory;
          inventorySummary = {
            functionCount: inv.functionCount,
            exportedNames: inv.exportedNames.slice(0, 24),
            stringLiteralCount: inv.stringLiterals.length,
            commentCount: inv.comments.length,
            numericTableCount: inv.numericTables.length,
            modularExpressionCount: inv.modularExpressions.length,
            fromCharCodeCalls: inv.fromCharCodeCalls,
            encodedStringCount: inv.encodedStringLike.length,
            mangledIdentifierCount: inv.mangledIdentifiers.length,
            parseErrorCount: inv.parseErrors.length,
            truncated: inv.truncated,
          };
        }
      }

      const operationIds = capability.operations.filter((op) => op !== "js.semantics" || s.format === "javascript");
      const queryHash = queryHashOf("inspect", s.id);
      s.opPages.set("inspect", {
        operationId: "inspect",
        queryHash,
        snapshot: s.ledger.snapshotHash(),
        evidenceIds: observations.map((o) => o.evidenceId),
      });
      advancePhase(s, "inspecting");

      return this.finish(
        s,
        makeEnvelope<InspectData>({
          status: "ok",
          data: {
            format: s.format,
            operationIds,
            observations,
            inventory: inventorySummary,
            diagnostics,
            limitations: [...new Set(limitations)],
            unsupported: false,
            page: { total: observations.length, cap: s.governor.profile.maxEvidencePage },
          },
          usage: s.governor.usage(),
        }),
      );
    });
  }

  async evidence(args: { sessionId?: unknown; cursor?: unknown }): Promise<Envelope<EvidenceData>> {
    return this.guard(args?.sessionId, async (session) => {
      const s = session!;
      s.governor.startCall();
      s.governor.checkWall();
      let cursor: string | undefined;
      if (args?.cursor !== undefined && args.cursor !== null) {
        if (typeof args.cursor !== "string") throw new BlcError("INVALID_CURSOR", "cursor must be a string");
        cursor = args.cursor;
      }
      const queryHash = queryHashOf("evidence", s.id);
      const slice = evidencePage(s, queryHash, cursor, s.governor.profile.maxEvidencePage);
      return this.finish(
        s,
        makeEnvelope<EvidenceData>({
          status: "ok",
          data: { items: slice.items, total: slice.total, pageIndex: slice.pageIndex, snapshot: slice.snapshot },
          usage: s.governor.usage(),
          nextCursor: slice.nextCursor,
        }),
      );
    }, );
  }

  async test(args: { sessionId?: unknown; planId?: unknown }): Promise<Envelope<TestData>> {
    return this.guard(args?.sessionId, async (session) => {
      const s = session!;
      s.governor.startCall();
      s.governor.checkWall();
      requireSandbox(s);
      if (typeof args?.planId !== "string" || !/^[a-z0-9-]{1,64}$/.test(args.planId)) {
        throw new BlcError("MALFORMED_INPUT", "planId must match ^[a-z0-9-]{1,64}$");
      }
      const planId = args.planId;
      if (!s.loadedScope.scope.registeredTestPlanIds.includes(planId)) {
        throw new BlcError("TEST_NOT_APPROVED", "planId is not registered for this scope");
      }
      const plans = await this.getPlans();
      const plan: TestPlan | undefined = plans?.plans.find((p) => p.planId === planId);
      if (!plan) throw new BlcError("TEST_NOT_APPROVED", "planId is not registered on this host");
      if (plan.format !== s.format) {
        throw new BlcError("TEST_NOT_APPROVED", `plan format ${plan.format} does not match target format ${s.format}`);
      }
      const entry = await this.findManifestEntry(s);
      if (!entry || entry.planId !== planId) {
        throw new BlcError("TEST_NOT_APPROVED", "target bytes are not registered against this plan in the fixture manifest");
      }
      await verifyTargetUnchanged(s.target, (n) => s.governor.chargeBytes(n));

      const started = Date.now();
      const results: TestRunRecord["results"] = [];
      const evidenceIds: string[] = [];
      let passed = 0;
      let failed = 0;
      let timedOut = 0;
      let stopped = false;

      for (const assertion of plan.assertions) {
        if (stopped) {
          results.push({ assertionId: assertion.id, status: "skipped", observed: null, expected: null, detail: "skipped after a timeout" });
          continue;
        }
        const outcome: AssertionOutcome = await runAssertion(
          {
            sandboxEnabled: s.sandboxEnabled,
            fixturePath: s.target.realPath,
            expectedSha256: s.target.sha256,
            oracleId: plan.oracleId,
            timeoutMs: plan.timeoutMs,
          },
          assertion,
        );
        s.governor.recordWorkerWall(outcome.durationMs);
        const record = s.ledger.add({
          targetSha256: s.target.sha256,
          kind: "fixture-oracle",
          locator: `assertion:${assertion.id}`,
          method: "fixture-worker-oracle",
          toolVersion: TOOL_VERSION,
          summary: `Assertion ${assertion.id}: ${outcome.status}.`,
          trustClass: "independent-oracle",
          detail: {
            status: outcome.status,
            assertionId: assertion.id,
            fn: assertion.fn,
            args: assertion.args,
            observed: outcome.observed,
            expected: outcome.expected,
            oracleId: plan.oracleId,
            planId,
            detail: outcome.detail ?? null,
          },
        });
        evidenceIds.push(record.id);
        if (outcome.status === "match") passed += 1;
        else if (outcome.status === "timeout") {
          timedOut += 1;
          stopped = true;
        } else failed += 1;
        results.push({
          assertionId: assertion.id,
          status: outcome.status === "unavailable" || outcome.status === "refused" ? "error" : outcome.status,
          observed: outcome.observed,
          expected: outcome.expected,
          ...(outcome.detail ? { detail: outcome.detail } : {}),
        });
      }

      const run: TestRunRecord = {
        runId: "run-" + createHash("sha256").update(`${s.id}|${planId}|${Date.now()}|${results.length}`).digest("hex").slice(0, 16),
        planId,
        targetSha256: s.target.sha256,
        passed,
        failed,
        timedOut,
        results,
        oracleId: plan.oracleId,
        durationMs: Date.now() - started,
        evidenceIds,
      };
      s.tests.push(run);
      return this.finish(
        s,
        makeEnvelope<TestData>({
          status: "ok",
          data: { run, targetSha256: s.target.sha256 },
          usage: s.governor.usage(),
        }),
      );
    });
  }

  async recover(args: { sessionId?: unknown; planId?: unknown }): Promise<Envelope<RecoverData>> {
    return this.guard(args?.sessionId, async (session) => {
      const s = session!;
      s.governor.startCall();
      s.governor.checkWall();
      requireSandbox(s);
      if (typeof args?.planId !== "string" || !/^[a-z0-9-]{1,64}$/.test(args.planId)) {
        throw new BlcError("MALFORMED_INPUT", "planId must match ^[a-z0-9-]{1,64}$");
      }
      const planId = args.planId;
      if (!s.loadedScope.scope.registeredTestPlanIds.includes(planId)) {
        throw new BlcError("TEST_NOT_APPROVED", "planId is not registered for this scope");
      }
      const plans = await this.getPlans();
      const plan: TestPlan | undefined = plans?.plans.find((p) => p.planId === planId);
      if (!plan) throw new BlcError("TEST_NOT_APPROVED", "planId is not registered on this host");
      if (plan.format !== s.format) {
        throw new BlcError("TEST_NOT_APPROVED", `plan format ${plan.format} does not match target format ${s.format}`);
      }
      const entry = await this.findManifestEntry(s);
      if (!entry || entry.planId !== planId) {
        throw new BlcError("TEST_NOT_APPROVED", "target bytes are not registered against this plan in the fixture manifest");
      }
      await verifyTargetUnchanged(s.target, (n) => s.governor.chargeBytes(n));
      const source = await this.readText(s);

      const outputPath = path.join(this.config.recoveryDir, `${entry.fixtureId}-recovered.js`);
      const outcome = await recoverTarget({
        sandboxEnabled: s.sandboxEnabled,
        fixturePath: s.target.realPath,
        expectedSha256: s.target.sha256,
        source,
        plan,
        outputPath,
      });

      s.ledger.add({
        targetSha256: s.target.sha256,
        kind: "recovery-slice",
        locator: "recovery",
        method: "counterfactual-elimination",
        toolVersion: TOOL_VERSION,
        summary: `Recovered slice: ${outcome.originalBytes} -> ${outcome.recoveredBytes} bytes, ${outcome.acceptedDeletions} deletion(s), plan verification ${outcome.verification.passed}/${outcome.verification.total}.`,
        trustClass: "tool-computed",
        detail: {
          planId,
          originalBytes: outcome.originalBytes,
          recoveredBytes: outcome.recoveredBytes,
          acceptedDeletions: outcome.acceptedDeletions,
          rounds: outcome.rounds,
          gridSize: outcome.gridSize,
          verification: outcome.verification,
        },
      });

      const verified = outcome.verification.failed === 0 && outcome.verification.timedOut === 0;
      const warnings: string[] = [];
      if (!verified) {
        warnings.push(
          `Recovered slice failed plan verification (${outcome.verification.failed} failed, ${outcome.verification.timedOut} timed out); slice is not equivalent on the registered oracle.`,
        );
      }
      return this.finish(
        s,
        makeEnvelope<RecoverData>({
          status: verified ? "ok" : "partial",
          data: {
            planId,
            targetSha256: s.target.sha256,
            recoveredPath: outcome.recoveredPath,
            originalBytes: outcome.originalBytes,
            recoveredBytes: outcome.recoveredBytes,
            removedBytes: outcome.removedBytes,
            acceptedDeletions: outcome.acceptedDeletions,
            rounds: outcome.rounds,
            gridSize: outcome.gridSize,
            verification: outcome.verification,
          },
          usage: s.governor.usage(),
          warnings,
        }),
      );
    });
  }

  async unseal(args: { sessionId?: unknown; planId?: unknown }): Promise<Envelope<UnsealData>> {
    return this.guard(args?.sessionId, async (session) => {
      const s = session!;
      s.governor.startCall();
      s.governor.checkWall();
      if (!s.loadedScope.scope.allowedOperations.includes("unseal")) {
        throw new BlcError("OUT_OF_SCOPE", "unseal is not an allowed operation for this scope");
      }
      if (typeof args?.planId !== "string" || !/^[a-z0-9-]{1,64}$/.test(args.planId)) {
        throw new BlcError("MALFORMED_INPUT", "planId must match ^[a-z0-9-]{1,64}$");
      }
      const planId = args.planId;
      if (!s.loadedScope.scope.registeredTestPlanIds.includes(planId)) {
        throw new BlcError("TEST_NOT_APPROVED", "planId is not registered for this scope");
      }
      const plans = await this.getPlans();
      const plan: TestPlan | undefined = plans?.plans.find((p) => p.planId === planId);
      if (!plan) throw new BlcError("TEST_NOT_APPROVED", "planId is not registered on this host");
      if (plan.format !== "javascript") {
        throw new BlcError("TEST_NOT_APPROVED", "derived artifacts are verified as JavaScript; the plan format must be javascript");
      }
      await verifyTargetUnchanged(s.target, (n) => s.governor.chargeBytes(n));
      const bytes = await this.readBuffer(s);
      const unsealStarted = Date.now();
      let outcome = unsealBuffer(bytes);

      let loaderEval: UnsealData["loaderEval"] = null;
      if (outcome.mainVirtualPath === null && outcome.loaders.length > 0 && outcome.ciphertexts.length > 0) {
        const evalOutcome = await runLoaderEval({
          loaders: outcome.loaders,
          blobs: outcome.ciphertexts,
          digests: outcome.digests,
          sandboxEnabled: s.sandboxEnabled,
          timeoutMs: 5000,
        });
        loaderEval = { status: evalOutcome.status, calls: evalOutcome.calls, keysCaptured: evalOutcome.keysCaptured };
        if (evalOutcome.attempts.length > 0) {
          const newFiles: UnsealedFile[] = evalOutcome.attempts.map((attempt) => ({
            virtualPath: `loader-eval/${attempt.scheme.replace(/[^a-zA-Z0-9._-]/g, "_")}.dec.js`,
            size: attempt.plaintext.length,
            sha256: createHash("sha256").update(attempt.plaintext).digest("hex"),
            kind: "plaintext-js" as const,
            scheme: attempt.scheme,
            keyFingerprint: attempt.keyFingerprint,
            digestMatched: attempt.digestMatched,
            jsSignals: attempt.jsSignals,
            printable: attempt.printable,
            data: attempt.plaintext,
          }));
          const files = [...outcome.files, ...newFiles];
          const confirmedAdded = evalOutcome.attempts.filter((a) => a.digestMatched !== null).length;
          outcome = {
            ...outcome,
            files,
            mainVirtualPath: pickMain(files)?.virtualPath ?? null,
            digestsConfirmed: outcome.digestsConfirmed + confirmedAdded,
            durationMs: Date.now() - unsealStarted,
          };
        }
      }

      const filesView = outcome.files.map((f) => ({
        virtualPath: f.virtualPath,
        kind: f.kind as string,
        size: f.size,
        sha256: f.sha256,
        scheme: f.scheme,
        keyFingerprint: f.keyFingerprint,
        digestMatched: f.digestMatched !== null,
      }));
      const ledgerDetail = {
        planId,
        containers: outcome.containers,
        files: filesView.slice(0, 64),
        keyCandidates: outcome.keyCandidates,
        digestsDeclared: outcome.digestsDeclared,
        digestsConfirmed: outcome.digestsConfirmed,
        mainVirtualPath: outcome.mainVirtualPath,
        loaderEval,
      };
      const unsealMethod = loaderEval ? "static-container-unseal+loader-eval" : "static-container-unseal";

      if (outcome.mainVirtualPath === null) {
        s.ledger.add({
          targetSha256: s.target.sha256,
          kind: "container-map",
          locator: "unseal",
          method: unsealMethod,
          toolVersion: TOOL_VERSION,
          summary: `Unseal produced no recoverable module: ${outcome.containers.length} container(s), ${outcome.files.length} entr(ies), ${outcome.keyCandidates} key candidate(s)${loaderEval ? `, loader-eval ${loaderEval.status} (${loaderEval.keysCaptured} key(s) captured)` : ""}.`,
          trustClass: "tool-computed",
          detail: ledgerDetail,
        });
        throw new BlcError("UNSUPPORTED_FORMAT", "no recoverable JavaScript module was recovered from the sealed container");
      }

      const mainFile = outcome.files.find((f) => f.virtualPath === outcome.mainVirtualPath)!;
      const fixtureId = `derived-${s.target.sha256.slice(0, 12)}`;
      const derivedDir = path.join(this.config.unsealedDir, fixtureId);
      await fsp.mkdir(derivedDir, { recursive: true });
      const sanitize = (virtualPath: string): string => {
        const cleaned = virtualPath
          .replace(/\\/g, "/")
          .split("/")
          .map((seg) => seg.replace(/[^a-zA-Z0-9._-]/g, "_"))
          .filter((seg) => seg !== "" && seg !== "." && seg !== "..")
          .join("/");
        return cleaned.length > 0 ? cleaned.slice(0, 200) : "entry";
      };
      for (const f of outcome.files) {
        if (f.kind === "other") continue;
        const dest = path.join(derivedDir, "entries", sanitize(f.virtualPath));
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.writeFile(dest, f.data);
      }
      const mainPath = path.join(derivedDir, "main.js");
      await fsp.writeFile(mainPath, mainFile.data);

      const derivedManifest = labManifestSchema.parse({
        schemaVersion: "1.0",
        manifestId: fixtureId,
        generatedAt: new Date().toISOString(),
        generatorVersion: "unseal",
        testVectorSha256: createHash("sha256").update(JSON.stringify(plan.assertions)).digest("hex"),
        entries: [
          {
            fixtureId,
            family: "derived",
            format: "javascript",
            label: "protected-bla-real",
            expectedDetection: "unknown",
            split: "development",
            seed: 0,
            path: mainPath,
            sha256: mainFile.sha256,
            planId,
            protectedBy: "bla-agents",
          },
        ],
      });
      await fsp.writeFile(path.join(derivedDir, "manifest-entry.json"), JSON.stringify(derivedManifest, null, 2) + "\n", "utf8");

      const stat = await fsp.stat(mainPath);
      const realMainPath = await fsp.realpath(mainPath);
      const derivedTarget: AdmittedTarget = {
        realPath: realMainPath,
        displayPath: path.relative(process.cwd(), realMainPath).split(path.sep).join("/"),
        sha256: mainFile.sha256,
        byteSize: mainFile.data.length,
        stats: stat,
      };
      const derivedGovernor = new BudgetGovernor(BUDGET_PROFILES[s.loadedScope.scope.budgetProfile]);
      const derived = this.sessions.create(s.loadedScope, derivedTarget, "javascript", derivedGovernor, s.sandboxEnabled);
      this.manifestEntries = undefined;

      s.ledger.add({
        targetSha256: s.target.sha256,
        kind: "container-map",
        locator: "unseal",
        method: unsealMethod,
        toolVersion: TOOL_VERSION,
        summary: `Unsealed ${outcome.containers.map((c) => c.kind).join("+") || "raw"}: ${outcome.files.filter((f) => f.kind === "plaintext-js").length} plaintext module(s), ${outcome.keyCandidates} key candidate(s), ${outcome.digestsConfirmed}/${outcome.digestsDeclared} declared digest(s) confirmed${loaderEval ? `; loader-eval ${loaderEval.status}, ${loaderEval.keysCaptured} key(s) captured` : ""}; derived session ${derived.id}.`,
        trustClass: "tool-computed",
        detail: { ...ledgerDetail, derivedSessionId: derived.id, derivedSha256: mainFile.sha256 },
      });

      const warnings: string[] = [];
      if (outcome.digestsDeclared > 0 && outcome.digestsConfirmed === 0) {
        warnings.push("No declared digest matched a recovered module; acceptance rested on structural validation only.");
      }
      if (loaderEval && loaderEval.status !== "ok" && loaderEval.status !== "unavailable") {
        warnings.push(`Loader evaluation ended ${loaderEval.status}; static acceptance alone determined the derived module.`);
      }
      return this.finish(
        s,
        makeEnvelope<UnsealData>({
          status: "ok",
          data: {
            planId,
            sealed: { targetSha256: s.target.sha256, byteSize: bytes.length },
            containers: outcome.containers,
            files: filesView,
            keyCandidates: outcome.keyCandidates,
            digests: { declared: outcome.digestsDeclared, confirmed: outcome.digestsConfirmed },
            loaderEval,
            derived: {
              sessionId: derived.id,
              fixtureId,
              planId,
              mainPath,
              sha256: mainFile.sha256,
            },
            durationMs: outcome.durationMs,
          },
          usage: s.governor.usage(),
          warnings,
        }),
      );
    });
  }

  private buildClaims(session: Session): void {
    const records = session.ledger.list();
    const addClaim = (statement: string, evidenceIds: string[]): void => {
      if (evidenceIds.length === 0) return;
      const { claim } = validateClaimAgainstEvidence(session.id, statement, evidenceIds, records);
      if (!session.claims.some((c) => c.id === claim.id)) session.claims.push(claim);
    };
    if (session.detection) {
      addClaim(
        `Classifier outcome for target ${session.target.sha256.slice(0, 12)}: ${session.detection.classification}.`,
        session.detection.evidenceIds,
      );
    }
    for (const run of session.tests) {
      addClaim(
        `Fixture assertions for plan ${run.planId} matched the independent oracle: ${run.passed}/${run.passed + run.failed + run.timedOut}.`,
        run.evidenceIds,
      );
    }
  }

  async report(args: { sessionId?: unknown; cursor?: unknown }): Promise<Envelope<ReportData>> {
    return this.guard(args?.sessionId, async (session) => {
      const s = session!;
      s.governor.startCall();
      s.governor.checkWall();
      this.buildClaims(s);
      let cursor: string | undefined;
      if (args?.cursor !== undefined && args.cursor !== null) {
        if (typeof args.cursor !== "string") throw new BlcError("INVALID_CURSOR", "cursor must be a string");
        cursor = args.cursor;
      }
      const queryHash = queryHashOf("report", s.id, s.target.sha256);
      const slice = evidencePage(s, queryHash, cursor, s.governor.profile.maxEvidencePage);
      const limitations = new Set<string>();
      for (const l of s.detection?.limitations ?? []) limitations.add(l);
      for (const l of s.plan?.limitations ?? []) limitations.add(l);
      limitations.add("Executed tests cover only the registered assertions and recorded environment.");
      limitations.add("Detection classification is structural and heuristic; it is not a proof of protection or of its absence.");
      const reportId = "rep-" + createHash("sha256")
        .update(`${s.id}|${slice.snapshot}|${s.tests.length}|${s.claims.length}`)
        .digest("hex")
        .slice(0, 16);
      advancePhase(s, "reported");
      return this.finish(
        s,
        makeEnvelope<ReportData>({
          status: "ok",
          data: {
            reportId,
            generatedAt: new Date(this.config.now()).toISOString(),
            target: {
              path: s.target.displayPath,
              sha256: s.target.sha256,
              byteSize: s.target.byteSize,
              format: s.format,
            },
            scope: { scopeId: s.loadedScope.scope.scopeId, file: path.basename(s.loadedScope.filePath) },
            detection: s.detection ? { classification: s.detection.classification, provenance: s.detection.provenance } : null,
            plan: s.plan ? { operationIds: s.plan.operationIds, obligations: s.plan.obligations } : null,
            tests: s.tests.map((t) => ({ runId: t.runId, planId: t.planId, passed: t.passed, failed: t.failed, timedOut: t.timedOut })),
            claims: s.claims,
            evidence: { total: slice.total, items: slice.items, pageIndex: slice.pageIndex },
            limitations: [...limitations],
            sandboxEnabled: s.sandboxEnabled,
          },
          usage: s.governor.usage(),
          nextCursor: slice.nextCursor,
        }),
        s.governor.profile.maxReportBytes,
      );
    });
  }

  async benchmark(args: { manifestPath?: unknown }): Promise<Envelope<BenchmarkData>> {
    return this.guard(undefined, async () => {
      const manifestPath =
        typeof args?.manifestPath === "string" && args.manifestPath.length > 0 && args.manifestPath.length <= 1024
          ? args.manifestPath
          : path.join(this.config.fixturesDir, "manifests", "lab.json");

      let raw: string;
      try {
        raw = await fsp.readFile(manifestPath, "utf8");
      } catch {
        throw new BlcError("MALFORMED_INPUT", "benchmark manifest is unreadable");
      }
      if (raw.length > MANIFEST_CAP) throw new BlcError("BUDGET_EXCEEDED", "benchmark manifest exceeds the size cap");
      let manifest: LabManifest;
      try {
        manifest = labManifestSchema.parse(JSON.parse(raw));
      } catch {
        throw new BlcError("MALFORMED_INPUT", "benchmark manifest failed schema validation");
      }

      let fixturesRoot: string;
      try {
        fixturesRoot = await fsp.realpath(this.config.fixturesDir);
      } catch {
        throw new BlcError("MALFORMED_INPUT", "fixtures directory is unavailable");
      }

      const naive = emptyArm();
      const lla = emptyArm();
      const attempts: BenchmarkData["attempts"] = [];
      const byLabel = new Map<string, { label: string; total: number; llaCorrect: number; naiveCorrect: number }>();
      const excluded = { nonJavaScript: 0, unknownLabel: 0, integrityMismatch: 0 };
      let evaluated = 0;
      let bytesRead = 0;

      for (const entry of manifest.entries.slice(0, 64)) {
        if (entry.format !== "javascript") {
          excluded.nonJavaScript += 1;
          continue;
        }
        if (entry.expectedDetection === "unknown") {
          excluded.unknownLabel += 1;
          continue;
        }
        const resolved = path.resolve(this.config.fixturesDir, entry.path);
        const rel = path.relative(fixturesRoot, resolved);
        if (rel.startsWith("..") || path.isAbsolute(rel)) {
          excluded.integrityMismatch += 1;
          continue;
        }
        let source: string;
        try {
          const stat = await fsp.stat(resolved);
          if (!stat.isFile() || stat.size > BENCH_FIXTURE_CAP) {
            excluded.integrityMismatch += 1;
            continue;
          }
          source = await fsp.readFile(resolved, "utf8");
        } catch {
          excluded.integrityMismatch += 1;
          continue;
        }
        const { sha256: recorded } = await sha256File(resolved, BENCH_FIXTURE_CAP);
        if (recorded !== entry.sha256) {
          excluded.integrityMismatch += 1;
          continue;
        }
        bytesRead += Buffer.byteLength(source, "utf8");
        evaluated += 1;

        const expectedPositive = entry.expectedDetection === "suspected" || entry.expectedDetection === "confirmed";
        const adapter = scanJavaScript(source);
        const inventory = adapter.inventory as JsInventory;
        const computation = computeDetection(inventory, { trustedManifest: false });
        const llaPositive: boolean | null = computation.classification === "unknown" ? null : isPositive(computation.classification);
        const naivePositive = naiveClassify(source);

        for (const [arm, positive] of [
          [naive, naivePositive],
          [lla, llaPositive],
        ] as [BenchmarkArm, boolean | null][]) {
          if (positive === null) arm.abstained += 1;
          else if (expectedPositive && positive) arm.tp += 1;
          else if (expectedPositive && !positive) arm.fn += 1;
          else if (!expectedPositive && positive) arm.fp += 1;
          else arm.tn += 1;
        }

        const row = byLabel.get(entry.label) ?? { label: entry.label, total: 0, llaCorrect: 0, naiveCorrect: 0 };
        row.total += 1;
        if (llaPositive === expectedPositive) row.llaCorrect += 1;
        if (naivePositive === expectedPositive) row.naiveCorrect += 1;
        byLabel.set(entry.label, row);
        attempts.push({
          fixtureId: entry.fixtureId,
          label: entry.label,
          expected: entry.expectedDetection,
          lla: computation.classification,
          naive: naivePositive,
        });
      }

      const usage: Usage = {
        calls: 1,
        bytesRead,
        workerWallMs: 0,
        outputBytes: 0,
        tokensMeasured: null,
      };
      const corpusHasReal = manifest.entries.some((e) => e.protectedBy === "bla-agents");
      return this.finish(
        null,
        makeEnvelope<BenchmarkData>({
          status: "ok",
          data: {
            manifestId: manifest.manifestId,
            mode: "offline-mock",
            evaluated,
            excluded,
            naive,
            lla,
            byLabel: [...byLabel.values()].sort((a, b) => (a.label < b.label ? -1 : 1)),
            attempts,
            tokensMeasured: null,
            limitations: [
              corpusHasReal
                ? "Corpus includes upstream bla-agents artifacts imported under fixtures/upstream (provenance files alongside); labels come from the host import manifest, not from an independent upstream oracle."
                : "Synthetic fixtures only; no upstream BLA artifacts were generated, executed or scored.",
              "Token measurements require a provider-backed run and are recorded as null in this mode.",
              "Labels come from the host fixture manifest, not from an independent upstream oracle.",
              "Expected class 'unknown' entries are excluded from the confusion matrix.",
            ],
          },
          usage,
        }),
      );
    });
  }

  async doctor(): Promise<Envelope<DoctorData>> {
    return this.guard(undefined, async () => {
      const probe = await probeSandbox();
      let workerPresent = true;
      try {
        await fsp.access(workerPath());
      } catch {
        workerPresent = false;
      }
      const scopes = await loadScopeRegistry(this.config.scopeDir).catch(() => new Map<string, LoadedScope>());
      let manifestsPresent = true;
      try {
        const names = await fsp.readdir(path.join(this.config.fixturesDir, "manifests"));
        manifestsPresent = names.some((n) => n.endsWith(".json"));
      } catch {
        manifestsPresent = false;
      }
      let plansPresent = true;
      try {
        await fsp.access(path.join(this.config.fixturesDir, "plans", "plans.json"));
      } catch {
        plansPresent = false;
      }
      const data: DoctorData = {
        node: process.version,
        platform: `${process.platform} ${process.arch}`,
        sandbox: { enabled: this.config.sandboxEnabled, workerPresent, probe },
        scopes: {
          directory: this.config.scopeDir,
          count: scopes.size,
          ids: [...scopes.keys()].sort(),
        },
        fixtures: { manifestsPresent, plansPresent },
        limits: BUDGET_PROFILES.default,
      };
      return this.finish(
        null,
        makeEnvelope<DoctorData>({
          status: "ok",
          data,
          usage: { ...EMPTY_USAGE },
        }),
      );
    });
  }
}

export function createDefaultService(overrides: Partial<ServiceConfig> = {}): BlcService {
  const cwd = process.cwd();
  return new BlcService({
    scopeDir: overrides.scopeDir ?? process.env.LLA_SCOPE_DIR ?? path.resolve(cwd, "fixtures", "scopes"),
    fixturesDir: overrides.fixturesDir ?? process.env.LLA_FIXTURES_DIR ?? path.resolve(cwd, "fixtures"),
    sandboxEnabled: overrides.sandboxEnabled ?? (process.env.LLA_SANDBOX !== "off"),
    ...(overrides.unsealedDir ? { unsealedDir: overrides.unsealedDir } : {}),
    ...(overrides.recoveryDir ? { recoveryDir: overrides.recoveryDir } : {}),
    ...(overrides.now ? { now: overrides.now } : {}),
  });
}
