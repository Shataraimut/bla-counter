import { z } from "zod";

export const SCHEMA_VERSION = "1.0" as const;
export const TOOL_VERSION = "0.3.0" as const;

export const errorCodeSchema = z.enum([
  "OUT_OF_SCOPE",
  "BUDGET_EXCEEDED",
  "UNSUPPORTED_FORMAT",
  "MALFORMED_INPUT",
  "SANDBOX_UNAVAILABLE",
  "INVALID_CURSOR",
  "TEST_NOT_APPROVED",
  "TARGET_CHANGED",
]);
export type ErrorCodeName = z.infer<typeof errorCodeSchema>;

export const statusSchema = z.enum(["ok", "partial", "error", "refused"]);
export type EnvelopeStatus = z.infer<typeof statusSchema>;

export const usageSchema = z.object({
  calls: z.number().int().nonnegative(),
  bytesRead: z.number().int().nonnegative(),
  workerWallMs: z.number().nonnegative(),
  outputBytes: z.number().int().nonnegative(),
  tokensMeasured: z.number().int().nonnegative().nullable(),
});
export type Usage = z.infer<typeof usageSchema>;

export interface Envelope<T> {
  schemaVersion: typeof SCHEMA_VERSION;
  status: EnvelopeStatus;
  data: T | null;
  warnings: string[];
  usage: Usage;
  errorCode?: ErrorCodeName;
  nextCursor?: string | null;
}

export const EMPTY_USAGE: Usage = {
  calls: 0,
  bytesRead: 0,
  workerWallMs: 0,
  outputBytes: 0,
  tokensMeasured: null,
};

export function envelopeSchema<T extends z.ZodTypeAny>(data: T) {
  return z.object({
    schemaVersion: z.literal(SCHEMA_VERSION),
    status: statusSchema,
    data: data.nullable(),
    warnings: z.array(z.string()),
    usage: usageSchema,
    errorCode: errorCodeSchema.optional(),
    nextCursor: z.string().nullable().optional(),
  });
}

export const operationIdSchema = z.enum(["detect", "inventory", "inspect", "integrity", "test", "unseal", "recover", "report", "benchmark"]);
export type OperationName = z.infer<typeof operationIdSchema>;

export const scopeFileSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  scopeId: z.string().min(1).max(64).regex(/^[a-zA-Z0-9._-]+$/),
  enabled: z.boolean(),
  authorizationReference: z.string().min(1).max(512),
  approvedRoot: z.string().min(1).max(1024),
  targets: z.array(z.string().min(1).max(512)).max(256),
  allowedOperations: z.array(operationIdSchema).min(1),
  registeredTestPlanIds: z.array(z.string().min(1).max(64)).max(64),
  budgetProfile: z.enum(["default", "lab"]),
  networkAllowed: z.literal(false),
  trustedKeys: z.array(z.string().min(1).max(1024)).max(32).optional(),
});
export type ScopeFile = z.infer<typeof scopeFileSchema>;

export const evidenceKindSchema = z.enum([
  "byte-observation",
  "parser-observation",
  "fixture-oracle",
  "runtime-observation",
  "declared-metadata",
  "trusted-manifest",
  "semantic-proof",
  "integrity-check",
  "recovery-slice",
  "container-map",
]);
export type EvidenceKind = z.infer<typeof evidenceKindSchema>;

export const trustClassSchema = z.enum([
  "untrusted-artifact",
  "tool-computed",
  "independent-oracle",
  "host-pinned",
]);
export type TrustClass = z.infer<typeof trustClassSchema>;

export const evidenceRecordSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: z.string().regex(/^ev-[0-9a-f]{32}$/),
  targetSha256: z.string().regex(/^[0-9a-f]{64}$/),
  kind: evidenceKindSchema,
  locator: z.string().min(1).max(256),
  method: z.string().min(1).max(128),
  toolVersion: z.string().min(1).max(64),
  summary: z.string().min(1).max(600),
  contentHash: z.string().regex(/^[0-9a-f]{64}$/),
  truncated: z.boolean(),
  trustClass: trustClassSchema,
  detail: z.record(z.string(), z.unknown()).optional(),
});
export type EvidenceRecord = z.infer<typeof evidenceRecordSchema>;

export const claimStateSchema = z.enum(["observed", "hypothesis", "verified", "contradicted", "unknown"]);
export type ClaimState = z.infer<typeof claimStateSchema>;

export const claimRecordSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: z.string().regex(/^cl-[0-9a-f]{16}$/),
  statement: z.string().min(1).max(512),
  state: claimStateSchema,
  evidenceIds: z.array(z.string()).max(64),
  counterEvidenceIds: z.array(z.string()).max(64),
  assumptions: z.array(z.string()).max(16),
  limitations: z.array(z.string()).max(16),
});
export type ClaimRecord = z.infer<typeof claimRecordSchema>;

export const formatIdSchema = z.enum([
  "javascript",
  "python",
  "wasm",
  "asar",
  "sqlite",
  "safetensors",
  "gguf",
  "native",
  "dex",
  "unknown",
]);
export type FormatId = z.infer<typeof formatIdSchema>;

export const detectionClassSchema = z.enum(["confirmed", "suspected", "unknown", "no_indicators_observed"]);
export type DetectionClass = z.infer<typeof detectionClassSchema>;

export const assertionSchema = z.object({
  id: z.string().min(1).max(64).regex(/^[a-z0-9-]+$/),
  fn: z.string().min(1).max(64),
  args: z.array(z.union([z.number(), z.string(), z.boolean(), z.null()])).max(8),
  expect: z.union([z.number(), z.string(), z.boolean(), z.null(), z.array(z.unknown())]).optional(),
  expectError: z.string().max(64).optional(),
});
export type Assertion = z.infer<typeof assertionSchema>;

export const testPlanSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  planId: z.string().min(1).max(64).regex(/^[a-z0-9-]+$/),
  fixtureFamily: z.string().min(1).max(64),
  format: formatIdSchema,
  oracleId: z.string().min(1).max(64),
  timeoutMs: z.number().int().min(100).max(30000),
  assertions: z.array(assertionSchema).min(1).max(64),
});
export type TestPlan = z.infer<typeof testPlanSchema>;

export const plansRegistrySchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  generatedBy: z.string().min(1).max(128),
  plans: z.array(testPlanSchema).min(0).max(32),
});
export type PlansRegistry = z.infer<typeof plansRegistrySchema>;

export const fixtureLabelSchema = z.enum([
  "clean",
  "protected-synthetic",
  "protected-bla-real",
  "minified",
  "obfuscated",
  "decoy-diagnostic",
  "mutant",
]);
export type FixtureLabel = z.infer<typeof fixtureLabelSchema>;

export const fixtureEntrySchema = z.object({
  fixtureId: z.string().min(1).max(64).regex(/^[a-z0-9-]+$/),
  family: z.string().min(1).max(64),
  format: formatIdSchema,
  label: fixtureLabelSchema,
  expectedDetection: detectionClassSchema,
  split: z.enum(["development", "holdout"]),
  seed: z.number().int().nonnegative(),
  path: z.string().min(1).max(1024),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  planId: z.string().nullable(),
  protectedBy: z.enum(["none", "synthetic-generator", "bla-agents"]),
});
export type FixtureEntry = z.infer<typeof fixtureEntrySchema>;

export const labManifestSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  manifestId: z.string().min(1).max(64),
  generatedAt: z.string().min(1).max(64),
  generatorVersion: z.string().min(1).max(32),
  testVectorSha256: z.string().regex(/^[0-9a-f]{64}$/),
  entries: z.array(fixtureEntrySchema).min(1).max(512),
});
export type LabManifest = z.infer<typeof labManifestSchema>;

export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return "[" + value.map(canonicalize).join(",") + "]";
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return "{" + entries.map(([k, v]) => JSON.stringify(k) + ":" + canonicalize(v)).join(",") + "}";
}
