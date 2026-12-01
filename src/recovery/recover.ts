import { spawn } from "node:child_process";
import { promises as fsp } from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { parse } from "@babel/parser";
import type { Assertion, TestPlan } from "../core/schemas.js";
import { BlcError } from "../core/errors.js";
import { runAssertion } from "../verification/harness.js";

const WORKER_PATH = fileURLToPath(new URL("../../sandbox/recover-worker.mjs", import.meta.url));
const MAX_GRID = 96;
const MAX_ROUNDS = 8;
const ROUND_CANDIDATE_CAP = 4096;
const ROUND_WALL_MS = 120_000;
const STDOUT_CAP = 256 * 1024;

export type RecoverRange = [number, number];

interface AstNode {
  type: string;
  start: number | null;
  end: number | null;
  [key: string]: unknown;
}

export interface RecoverOptions {
  sandboxEnabled: boolean;
  fixturePath: string;
  expectedSha256: string;
  source: string;
  plan: TestPlan;
  outputPath: string;
}

export interface RecoverOutcome {
  recoveredPath: string;
  originalBytes: number;
  recoveredBytes: number;
  removedBytes: number;
  acceptedDeletions: number;
  rounds: number;
  gridSize: number;
  removedPreview: string[];
  verification: { total: number; passed: number; failed: number; timedOut: number };
}

interface Candidate {
  range: RecoverRange;
  label: string;
}

interface RoundResult {
  status: string;
  data?: { gridSize: number; passes: RecoverRange[]; failures: unknown[]; unionOk: boolean };
  detail?: string;
}

function cutSource(source: string, ranges: RecoverRange[]): string {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  let out = "";
  let cursor = 0;
  for (const [start, end] of sorted) {
    if (start > cursor) out += source.slice(cursor, start);
    if (end > cursor) cursor = end;
  }
  out += source.slice(cursor);
  return out;
}

function rangeOf(node: AstNode): RecoverRange | null {
  if (typeof node.start !== "number" || typeof node.end !== "number" || node.end <= node.start) return null;
  return [node.start, node.end];
}

function collectExportInfo(body: AstNode[]): { exportStatements: Set<AstNode>; exportTargets: Set<string> } {
  const exportStatements = new Set<AstNode>();
  const exportTargets = new Set<string>();
  for (const stmt of body) {
    if (stmt.type !== "ExpressionStatement") continue;
    const expr = stmt.expression as AstNode | undefined;
    if (!expr || expr.type !== "AssignmentExpression") continue;
    const left = expr.left as AstNode | undefined;
    if (!left || left.type !== "MemberExpression") continue;
    const obj = left.object as AstNode | undefined;
    const prop = left.property as AstNode | undefined;
    if (!obj || !prop || obj.type !== "Identifier" || prop.type !== "Identifier") continue;
    const isModuleExports = obj.name === "module" && prop.name === "exports";
    const isExportsDot = obj.name === "exports";
    if (!isModuleExports && !isExportsDot) continue;
    exportStatements.add(stmt);
    const right = expr.right as AstNode | undefined;
    if (right && right.type === "ObjectExpression") {
      const properties = Array.isArray(right.properties) ? (right.properties as AstNode[]) : [];
      for (const p of properties) {
        const value = p.value as AstNode | undefined;
        if (value && value.type === "Identifier" && typeof value.name === "string") exportTargets.add(value.name);
      }
    }
  }
  return { exportStatements, exportTargets };
}

function isProtectedStatement(stmt: AstNode, exportStatements: Set<AstNode>, exportTargets: Set<string>): boolean {
  if (exportStatements.has(stmt)) return true;
  if (stmt.type === "FunctionDeclaration") {
    const id = stmt.id as AstNode | undefined;
    if (id && typeof id.name === "string" && exportTargets.has(id.name)) return true;
  }
  if (stmt.type === "VariableDeclaration") {
    const decls = Array.isArray(stmt.declarations) ? (stmt.declarations as AstNode[]) : [];
    for (const d of decls) {
      const id = d.id as AstNode | undefined;
      if (id && id.type === "Identifier" && typeof id.name === "string" && exportTargets.has(id.name)) return true;
    }
  }
  return false;
}

const NESTED_MIN_BYTES = 24;

function isNestedStatement(node: AstNode): boolean {
  if (node.type === "ExpressionStatement") return true;
  return node.type.endsWith("Statement") || node.type.endsWith("Declaration");
}

export function collectCandidates(source: string): { topLevel: Candidate[]; expressions: Candidate[]; exportTargets: Set<string> } {
  const ast = parse(source, {
    sourceType: "unambiguous",
    errorRecovery: false,
    allowReturnOutsideFunction: true,
    attachComment: false,
  }) as unknown as AstNode;
  const program = ast.program as AstNode;
  const body = Array.isArray(program.body) ? (program.body as AstNode[]) : [];
  const { exportStatements, exportTargets } = collectExportInfo(body);

  const topLevel: Candidate[] = [];
  for (const stmt of body) {
    if (isProtectedStatement(stmt, exportStatements, exportTargets)) continue;
    const range = rangeOf(stmt);
    if (!range) continue;
    topLevel.push({ range, label: `top:${stmt.type}:${range[1] - range[0]}B` });
  }

  const expressions: Candidate[] = [];
  const seen = new Set<string>();
  const stack: AstNode[] = [...body];
  while (stack.length > 0) {
    const node = stack.pop()!;
    const range = rangeOf(node);
    if (range && isNestedStatement(node) && !exportStatements.has(node)) {
      const key = range[0] + ":" + range[1];
      const size = range[1] - range[0];
      if (!seen.has(key) && size >= NESTED_MIN_BYTES && !isProtectedStatement(node, exportStatements, exportTargets)) {
        seen.add(key);
        const label = node.type === "ExpressionStatement" ? "expr" : "stmt";
        expressions.push({ range, label: `${label}:${node.type}:${size}B` });
      }
    }
    for (const key of Object.keys(node)) {
      if (key === "loc" || key === "start" || key === "end" || key === "range") continue;
      const value = node[key];
      if (Array.isArray(value)) {
        for (const child of value) {
          if (child && typeof child === "object" && typeof (child as AstNode).type === "string") stack.push(child as AstNode);
        }
      } else if (value && typeof value === "object" && typeof (value as AstNode).type === "string") {
        stack.push(value as AstNode);
      }
    }
  }
  expressions.sort((a, b) => b.range[1] - b.range[0] - (a.range[1] - a.range[0]));

  return { topLevel, expressions, exportTargets };
}

export function buildGrid(assertions: Assertion[]): [string, unknown[]][] {
  const seen = new Set<string>();
  const grid: [string, unknown[]][] = [];
  const push = (fn: string, args: unknown[]): void => {
    const key = fn + "|" + JSON.stringify(args);
    if (seen.has(key) || grid.length >= MAX_GRID) return;
    seen.add(key);
    grid.push([fn, args]);
  };
  const numericProbes = [-1, 0, 1, 31, 2147483647];
  for (const assertion of assertions) {
    push(assertion.fn, assertion.args);
  }
  for (const assertion of assertions) {
    if (grid.length >= MAX_GRID) break;
    for (let i = 0; i < assertion.args.length; i++) {
      const arg = assertion.args[i];
      if (typeof arg === "number") {
        for (const probe of numericProbes) {
          const variant = [...assertion.args];
          variant[i] = probe;
          push(assertion.fn, variant);
        }
      } else if (typeof arg === "string") {
        const variant = [...assertion.args];
        variant[i] = "";
        push(assertion.fn, variant);
      }
    }
  }
  return grid;
}

function overlaps(range: RecoverRange, accepted: RecoverRange[]): boolean {
  return accepted.some(([s, e]) => range[0] < e && s < range[1]);
}

async function runRound(
  fixturePath: string,
  expectedSha256: string,
  grid: [string, unknown[]][],
  accepted: RecoverRange[],
  candidates: RecoverRange[],
): Promise<RoundResult> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "lla-recover-"));
  try {
    const requestPath = path.join(dir, "request.json");
    await fsp.writeFile(requestPath, JSON.stringify({ fixturePath, expectedSha256, grid, accepted, candidates }), "utf8");
    return await new Promise<RoundResult>((resolve) => {
      let settled = false;
      let stdout = "";
      let stderr = "";
      const finish = (result: RoundResult): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };
      let child;
      try {
        child = spawn(
          process.execPath,
          [
            "--permission",
            `--allow-fs-read=${WORKER_PATH}`,
            `--allow-fs-read=${fixturePath}`,
            `--allow-fs-read=${requestPath}`,
            "--no-warnings",
            WORKER_PATH,
            requestPath,
          ],
          { stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
        );
      } catch (err) {
        resolve({ status: "spawn-failed", detail: err instanceof Error ? err.message : "spawn failed" });
        return;
      }
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        finish({ status: "timeout", detail: "recovery round exceeded its wall limit and was killed" });
      }, ROUND_WALL_MS);
      child.stdout.on("data", (chunk: Buffer) => {
        if (stdout.length < STDOUT_CAP) stdout += chunk.toString("utf8");
      });
      child.stderr.on("data", (chunk: Buffer) => {
        if (stderr.length < STDOUT_CAP) stderr += chunk.toString("utf8");
      });
      child.on("error", (err) => finish({ status: "spawn-failed", detail: err.message }));
      child.on("close", (code) => {
        const lines = stdout.split(/\r?\n/).filter((l) => l.trim().length > 0);
        const last = lines.length > 0 ? lines[lines.length - 1]! : "";
        try {
          const parsed = JSON.parse(last) as RoundResult;
          finish(parsed);
        } catch {
          finish({ status: "error", detail: `worker produced no parseable result (exit ${code ?? "?"}): ${stderr.slice(0, 200)}` });
        }
      });
    });
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

interface StageOutcome {
  source: string;
  deletions: number;
  rounds: number;
}

async function eliminateStage(
  stageSource: string,
  fixturePath: string,
  expectedSha256: string,
  grid: [string, unknown[]][],
  tag: string,
): Promise<StageOutcome> {
  const { topLevel, expressions } = collectCandidates(stageSource);
  const accepted: RecoverRange[] = [];
  const remaining: Candidate[] = [...topLevel, ...expressions];
  let rounds = 0;
  let acceptedDeletions = 0;
  let staleRounds = 0;

  const rotate = (batch: Candidate[]): void => {
    const tried = new Set(batch);
    const keep: Candidate[] = [];
    const moved: Candidate[] = [];
    for (const c of remaining) (tried.has(c) ? moved : keep).push(c);
    remaining.length = 0;
    remaining.push(...keep, ...moved);
  };

  while (remaining.length > 0 && rounds < MAX_ROUNDS) {
    const batch = remaining
      .filter((c) => !overlaps(c.range, accepted))
      .slice(0, ROUND_CANDIDATE_CAP);
    if (batch.length === 0) break;
    rounds += 1;
    const roundStart = Date.now();
    const result = await runRound(fixturePath, expectedSha256, grid, accepted, batch.map((c) => c.range));
    if (result.status !== "ok" || !result.data) {
      if (result.status === "refused") throw new BlcError("TARGET_CHANGED", result.detail ?? "fixture hash mismatch during recovery");
      throw new BlcError("MALFORMED_INPUT", `recovery round failed: ${result.detail ?? result.status}`);
    }
    const passRanges = result.data.passes;
    if (process.env.LLA_RECOVER_TRACE) {
      process.stderr.write(
        `recover ${tag} round ${rounds}: batch=${batch.length} passes=${passRanges.length} union=${result.data.unionOk} accepted=${acceptedDeletions} remaining=${remaining.length} ms=${Date.now() - roundStart}\n`,
      );
    }
    const passSet = new Set(passRanges.map((r) => r[0] + ":" + r[1]));
    const dropFromRemaining = (predicate: (c: Candidate) => boolean): void => {
      for (let i = remaining.length - 1; i >= 0; i--) {
        if (predicate(remaining[i]!)) remaining.splice(i, 1);
      }
    };
    if (passRanges.length === 0) {
      staleRounds += 1;
      if (staleRounds > Math.ceil(remaining.length / ROUND_CANDIDATE_CAP) + 1) break;
      rotate(batch);
      continue;
    }
    staleRounds = 0;
    accepted.push(...passRanges);
    acceptedDeletions += passRanges.length;
    dropFromRemaining((c) => passSet.has(c.range[0] + ":" + c.range[1]));
    if (acceptedDeletions > 2000) break;
    if (passRanges.length < 10) break;
  }

  return { source: cutSource(stageSource, accepted), deletions: acceptedDeletions, rounds };
}

export async function recoverTarget(options: RecoverOptions): Promise<RecoverOutcome> {
  if (!options.sandboxEnabled) {
    throw new BlcError("SANDBOX_UNAVAILABLE", "recovery requires the sandbox; it is disabled on this host");
  }
  const grid = buildGrid(options.plan.assertions);
  if (grid.length === 0) throw new BlcError("MALFORMED_INPUT", "plan has no assertions usable as a differential grid");
  const { exportTargets } = collectCandidates(options.source);

  await fsp.mkdir(path.dirname(options.outputPath), { recursive: true });
  const stagePaths: string[] = [];
  let current = options.source;
  let currentPath = options.fixturePath;
  let currentSha = options.expectedSha256;
  let totalDeletions = 0;
  let totalRounds = 0;

  try {
    for (let stage = 0; stage < 3; stage++) {
      const outcome = await eliminateStage(current, currentPath, currentSha, grid, `s${stage}`);
      totalDeletions += outcome.deletions;
      totalRounds += outcome.rounds;
      if (outcome.deletions === 0) break;
      const saved = Buffer.byteLength(current, "utf8") - Buffer.byteLength(outcome.source, "utf8");
      current = outcome.source;
      if (saved < Math.max(24, Math.floor(Buffer.byteLength(current, "utf8") * 0.01))) break;
      const stagePath = options.outputPath + `.stage${stage}.js`;
      await fsp.writeFile(stagePath, current, "utf8");
      stagePaths.push(stagePath);
      currentPath = stagePath;
      currentSha = createHash("sha256").update(Buffer.from(current, "utf8")).digest("hex");
    }
  } finally {
    for (const p of stagePaths) await fsp.rm(p, { force: true }).catch(() => {});
  }

  const recovered = current;
  await fsp.writeFile(options.outputPath, recovered, "utf8");
  const recoveredSha = createHash("sha256").update(Buffer.from(recovered, "utf8")).digest("hex");

  let passed = 0;
  let failed = 0;
  let timedOut = 0;
  for (const assertion of options.plan.assertions) {
    const outcome = await runAssertion(
      {
        sandboxEnabled: options.sandboxEnabled,
        fixturePath: options.outputPath,
        expectedSha256: recoveredSha,
        oracleId: options.plan.oracleId,
        timeoutMs: options.plan.timeoutMs,
      },
      assertion,
    );
    if (outcome.status === "match") passed += 1;
    else if (outcome.status === "timeout") timedOut += 1;
    else failed += 1;
  }

  for (const name of exportTargets) {
    if (!new RegExp(`\\b${name}\\b`).test(recovered)) {
      throw new BlcError("MALFORMED_INPUT", `recovered source lost export binding ${name}`);
    }
  }

  return {
    recoveredPath: options.outputPath,
    originalBytes: Buffer.byteLength(options.source, "utf8"),
    recoveredBytes: Buffer.byteLength(recovered, "utf8"),
    removedBytes: Buffer.byteLength(options.source, "utf8") - Buffer.byteLength(recovered, "utf8"),
    acceptedDeletions: totalDeletions,
    rounds: totalRounds,
    gridSize: grid.length,
    removedPreview: [],
    verification: { total: options.plan.assertions.length, passed, failed, timedOut },
  };
}
