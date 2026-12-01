import { spawn } from "node:child_process";
import { promises as fsp } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import type { Assertion } from "../core/schemas.js";
import { oracleEvaluate, sameValue } from "./oracle.js";

const WORKER_PATH = fileURLToPath(new URL("../../sandbox/fixture-worker.mjs", import.meta.url));
const STDOUT_CAP = 128 * 1024;
const KILL_GRACE_MS = 1500;

export function workerPath(): string {
  return WORKER_PATH;
}

interface RawWorkerResult {
  status: "ok" | "error" | "refused" | "timeout" | "spawn-failed";
  value?: unknown;
  detail?: string;
  durationMs: number;
}

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "lla-worker-"));
  try {
    return await fn(dir);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function runWorker(
  fixturePath: string,
  expectedSha256: string,
  functionName: string,
  args: unknown[],
  timeoutMs: number,
): Promise<RawWorkerResult> {
  const started = Date.now();
  return withTempDir(async (dir) => {
    const requestPath = path.join(dir, "request.json");
    await fsp.writeFile(
      requestPath,
      JSON.stringify({ fixturePath, expectedSha256, functionName, args, timeoutMs }),
      "utf8",
    );

    return new Promise<RawWorkerResult>((resolve) => {
      let settled = false;
      let stdout = "";
      let stderr = "";
      const finish = (result: RawWorkerResult): void => {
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
        resolve({ status: "spawn-failed", detail: err instanceof Error ? err.message : "spawn failed", durationMs: 0 });
        return;
      }

      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        finish({ status: "timeout", detail: "worker exceeded its wall limit and was killed", durationMs: Date.now() - started });
      }, Math.max(500, timeoutMs) + KILL_GRACE_MS);

      child.stdout.on("data", (chunk: Buffer) => {
        if (stdout.length < STDOUT_CAP) stdout += chunk.toString("utf8");
      });
      child.stderr.on("data", (chunk: Buffer) => {
        if (stderr.length < STDOUT_CAP) stderr += chunk.toString("utf8");
      });
      child.on("error", (err) => {
        finish({ status: "spawn-failed", detail: err.message, durationMs: Date.now() - started });
      });
      child.on("close", (code) => {
        const durationMs = Date.now() - started;
        const lines = stdout.split(/\r?\n/).filter((l) => l.trim().length > 0);
        const last = lines.length > 0 ? lines[lines.length - 1]! : "";
        let parsed: unknown;
        try {
          parsed = JSON.parse(last);
        } catch {
          finish({
            status: "error",
            detail: `worker produced no parseable result (exit ${code ?? "?"}): ${stderr.slice(0, 200)}`,
            durationMs,
          });
          return;
        }
        const result = parsed as { status?: unknown; value?: unknown; detail?: unknown };
        if (result.status === "ok") {
          finish({ status: "ok", value: result.value, durationMs });
        } else if (result.status === "timeout") {
          finish({
            status: "timeout",
            detail: typeof result.detail === "string" ? result.detail : "worker reported a vm timeout",
            durationMs,
          });
        } else if (result.status === "refused") {
          finish({ status: "refused", detail: typeof result.detail === "string" ? result.detail : "refused", durationMs });
        } else {
          finish({
            status: "error",
            detail: typeof result.detail === "string" ? result.detail : "worker error",
            durationMs,
          });
        }
      });
    });
  });
}

export interface AssertionOutcome {
  status: "match" | "mismatch" | "error" | "timeout" | "refused" | "unavailable";
  observed: unknown;
  expected: unknown;
  detail?: string;
  durationMs: number;
}

export async function runAssertion(
  options: {
    sandboxEnabled: boolean;
    fixturePath: string;
    expectedSha256: string;
    oracleId: string;
    timeoutMs: number;
  },
  assertion: Assertion,
): Promise<AssertionOutcome> {
  const oracle = oracleEvaluate(options.oracleId, assertion);
  const expected = oracle.ok ? oracle.value : null;
  if (!options.sandboxEnabled) {
    return { status: "unavailable", observed: null, expected, detail: "sandbox execution disabled on this host", durationMs: 0 };
  }
  const raw = await runWorker(
    options.fixturePath,
    options.expectedSha256,
    assertion.fn,
    assertion.args,
    options.timeoutMs,
  );
  if (raw.status === "ok") {
    return {
      status: sameValue(raw.value, expected) ? "match" : "mismatch",
      observed: raw.value ?? null,
      expected,
      ...(sameValue(raw.value, expected) ? {} : { detail: "worker value differs from the independent oracle" }),
      durationMs: raw.durationMs,
    };
  }
  if (raw.status === "spawn-failed") {
    return { status: "unavailable", observed: null, expected, detail: raw.detail, durationMs: raw.durationMs };
  }
  return {
    status: raw.status === "refused" ? "refused" : raw.status === "timeout" ? "timeout" : "error",
    observed: null,
    expected,
    detail: raw.detail,
    durationMs: raw.durationMs,
  };
}

export interface SandboxProbe {
  available: boolean;
  detail: string;
  durationMs: number;
}

export async function probeSandbox(): Promise<SandboxProbe> {
  const started = Date.now();
  try {
    return await withTempDir(async (dir) => {
      const fixturePath = path.join(dir, "probe.js");
      const body = "module.exports = { probe: (a, b) => a + b };\n";
      await fsp.writeFile(fixturePath, body, "utf8");
      const sha = createHash("sha256").update(body).digest("hex");
      const raw = await runWorker(fixturePath, sha, "probe", [40, 2], 2000);
      if (raw.status === "ok" && raw.value === 42) {
        return { available: true, detail: "permission-model child, hash pin and vm evaluation all functional", durationMs: Date.now() - started };
      }
      return {
        available: false,
        detail: raw.status === "ok" ? "probe returned an unexpected value" : raw.detail ?? raw.status,
        durationMs: Date.now() - started,
      };
    });
  } catch (err) {
    return {
      available: false,
      detail: err instanceof Error ? err.message : "probe failed",
      durationMs: Date.now() - started,
    };
  }
}
